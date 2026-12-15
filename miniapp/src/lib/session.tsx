import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getSetting, getUserInfo } from "zmp-sdk";
import { get, put } from "./api";
import type { Me } from "./types";

type Session = { me: Me | null; error: string | null; reload: () => Promise<void>; setMe: (m: Me) => void };

const Ctx = createContext<Session>({ me: null, error: null, reload: async () => {}, setMe: () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      setMe(await get<Me>("/api/me"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // Internal app (testers only, not going through Zalo review): use the Zalo name & avatar by default so everyone
  // can tell who ordered what. Refresh silently when allowed; otherwise ask once on entry (declining blocks nothing,
  // and the name can still be changed in the app).
  useEffect(() => {
    if (!me || me.pending || import.meta.env.VITE_DEV_USER) return;
    const askOnce = () => {
      if (me.zaloName || readFlag(ASKED_KEY)) return;
      writeFlag(ASKED_KEY);
      return syncZaloProfile(me, setMe, true).catch(() => {
        /* declined – the "Dùng tên & ảnh Zalo" card stays available */
      });
    };
    getSetting()
      .then(({ authSetting }) => (authSetting?.["scope.userInfo"] ? syncZaloProfile(me, setMe, false) : askOnce()))
      .catch(() => askOnce());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id, me?.pending]);

  return <Ctx.Provider value={{ me, error, reload, setMe }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);

/** Admin of every restaurant (not limited by the owner to some of them). */
export const isFullAdmin = (me: Me | null) => me?.role === "admin" && !me.adminRestaurantIds?.length;

const ASKED_KEY = "zaloProfileAsked";
function readFlag(k: string) {
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
}
function writeFlag(k: string) {
  try {
    localStorage.setItem(k, "1");
  } catch {
    /* private storage – may ask again next time */
  }
}

/** Read name + avatar from Zalo (asking for permission when `ask`) and save them if they changed. */
async function syncZaloProfile(me: Me, setMe: (m: Me) => void, ask: boolean) {
  const { userInfo } = await getUserInfo({ autoRequestPermission: ask, avatarType: "normal" });
  if (userInfo.name && (userInfo.name !== me.zaloName || userInfo.avatar !== me.avatarUrl)) {
    setMe(await put<Me>("/api/me/profile", { zaloName: userInfo.name, avatarUrl: userInfo.avatar || null }));
  }
}

/** Ask for Zalo name/avatar after the user tapped a button that explains why. Returns false if declined. */
export function useZaloProfile() {
  const { me, setMe } = useSession();
  return async () => {
    if (!me) return false;
    try {
      await syncZaloProfile(me, setMe, true);
      return true;
    } catch {
      return false;
    }
  };
}
