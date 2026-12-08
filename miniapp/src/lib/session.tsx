import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getUserInfo } from "zmp-sdk";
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

  // Sync Zalo name/avatar once we know who the user is (asks for permission the first time).
  useEffect(() => {
    if (!me || import.meta.env.VITE_DEV_USER) return;
    getUserInfo({ autoRequestPermission: true, avatarType: "normal" })
      .then(({ userInfo }) => {
        if (userInfo.name && (userInfo.name !== me.zaloName || userInfo.avatar !== me.avatarUrl)) {
          return put<Me>("/api/me/profile", { zaloName: userInfo.name, avatarUrl: userInfo.avatar || null }).then(setMe);
        }
        return undefined;
      })
      .catch(() => {
        /* user declined – app still works with the Zalo ID only */
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  return <Ctx.Provider value={{ me, error, reload, setMe }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);
