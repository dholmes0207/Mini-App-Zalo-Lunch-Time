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

  // Zalo review rule 6.1: never pop the name/avatar permission on entry. Only refresh it silently when the user
  // already allowed it earlier; otherwise they allow it from the "Dùng tên & ảnh Zalo" card (useZaloProfile).
  useEffect(() => {
    if (!me || me.pending || import.meta.env.VITE_DEV_USER) return;
    getSetting()
      .then(({ authSetting }) => (authSetting?.["scope.userInfo"] ? syncZaloProfile(me, setMe, false) : undefined))
      .catch(() => {
        /* old Zalo without getSetting – wait for the user to tap "Cho phép" */
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id, me?.pending]);

  return <Ctx.Provider value={{ me, error, reload, setMe }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);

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
