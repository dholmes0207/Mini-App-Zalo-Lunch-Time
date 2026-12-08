import { useCallback, useRef, useState } from "react";
import { Modal } from "zmp-ui";

/**
 * In-app confirm dialog (window.confirm is unreliable inside the Zalo webview).
 * Usage: const [confirm, dialog] = useConfirm(); ... if (await confirm("Huỷ đơn?")) ...; render {dialog}
 */
export function useConfirm() {
  const [state, setState] = useState<{ title: string; description?: string } | null>(null);
  const resolver = useRef<(v: boolean) => void>();

  const confirm = useCallback((title: string, description?: string) => {
    setState({ title, description });
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = undefined;
    setState(null);
  };

  const dialog = (
    <Modal
      visible={!!state}
      title={state?.title}
      description={state?.description}
      onClose={() => close(false)}
      actions={[
        { text: "Không", close: true, onClick: () => close(false) },
        { text: "Đồng ý", highLight: true, danger: true, onClick: () => close(true) },
      ]}
    />
  );
  return [confirm, dialog] as const;
}
