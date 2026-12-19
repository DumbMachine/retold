/**
 * Settings' "Your phone": Retold also answers on this Mac's Wi-Fi address, and a phone that scans the code here
 * opens the same app, playing through this Mac's voice and library. The program does the pairing (phone.ts):
 * the code works once and for five minutes, and is made again before it runs out, so the one shown is always good.
 * Paired devices are listed with Forget. Only this computer can see or change any of it.
 */
import { encode } from "uqr";
import { useEffect, useMemo, useState } from "react";

import { Switch } from "@/model-settings";
import { ConfirmSheet, agoOf } from "@/ui";

interface PhoneView {
  readonly on: boolean;
  readonly listening: boolean;
  readonly address: string | null;
  readonly pair: { readonly url: string; readonly expiresAt: number } | null;
  readonly devices: readonly { readonly id: string; readonly name: string; readonly pairedAt: string; readonly lastSeen: string }[];
  readonly trouble?: string;
}

async function call(method: string, path: string, body?: unknown): Promise<PhoneView> {
  const response = await fetch(path, { method, cache: "no-store", ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const answer = (await response.json()) as PhoneView & { readonly error?: string };
  if (!response.ok) throw new Error(answer.error ?? "That could not be done.");
  return answer;
}

/** The code in fixed ink on paper whatever the edition, because a camera reads dark on light best. */
function Qr({ text }: { readonly text: string }) {
  const grid = useMemo(() => encode(text, { ecc: "M", border: 0 }), [text]);
  const quiet = 3;
  const size = grid.size + quiet * 2;
  let path = "";
  grid.data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    });
  });
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="size-44 shrink-0 rounded-xl" role="img" aria-label="Pairing code for your phone" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#f6f2eb" />
      <path d={path} fill="#25233a" />
    </svg>
  );
}

export function PhoneSettingsSection() {
  const [view, setView] = useState<PhoneView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgetting, setForgetting] = useState<PhoneView["devices"][number] | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void call("GET", "/api/phone")
        .then((next) => live && setView(next))
        .catch((failure: unknown) => live && setError(failure instanceof Error ? failure.message : "Could not read this."));
    read();
    // The code is made again before it runs out, and a phone that pairs shows up in the list.
    const timer = window.setInterval(read, 20_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);

  async function change(method: string, path: string, body?: unknown): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      setView(await call(method, path, body));
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : "That could not be done.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3" data-ui="phone" id="phone">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="t-section">Your phone</h2>
          <p className="t-meta">Listen on your phone: it opens Retold from this Mac over your Wi-Fi, with the same library and voice. This Mac has to be awake and on the same network.</p>
        </div>
        {view ? <Switch label="Listen on your phone" on={view.on} disabled={busy} onPress={() => void change("PUT", "/api/phone", { on: !view.on })} /> : null}
      </div>
      {error ? <p className="t-meta text-destructive">{error}</p> : null}
      {view?.on && view.trouble ? <p className="t-meta text-destructive">{view.trouble}</p> : null}
      {view?.on && view.pair ? (
        <div className="flex flex-col items-start gap-4 card-line p-4 sm:flex-row sm:items-center">
          <Qr text={view.pair.url} />
          <div className="flex min-w-0 flex-col gap-2">
            <p className="t-row">Scan with your phone’s camera</p>
            <p className="t-meta">It opens Retold in the phone’s browser, already let in. From there, Add to Home Screen keeps it a tap away.</p>
            <p className="t-meta">
              A code works once and for five minutes, and a new one comes up by itself. Retold is at <span className="font-mono text-foreground">{view.address}</span>.
            </p>
            <div>
              <button type="button" disabled={busy} className="btn btn-line lip-sm disabled:opacity-50" onClick={() => void change("POST", "/api/phone/code")}>
                New code
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {view && view.devices.length > 0 ? (
        <ul className="flex flex-col" aria-label="Paired devices">
          {view.devices.map((device) => (
            <li key={device.id} className="flex min-h-12 items-center gap-3 px-1">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="t-row">{device.name}</span>
                <span className="t-meta">
                  Paired {agoOf(device.pairedAt) ?? ""} · last used {agoOf(device.lastSeen) ?? ""}
                </span>
              </span>
              <button type="button" className="btn btn-line lip-sm" onClick={() => setForgetting(device)}>
                Forget
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {view?.on ? <p className="t-meta text-[0.8125rem]">The connection is not encrypted: on a shared network, such as a café’s, someone else on it could see and use the pairing. At home it is fine.</p> : null}
      <ConfirmSheet
        open={forgetting !== null}
        title={`Forget ${forgetting?.name ?? "this device"}?`}
        text="It will need to scan a new code to use Retold again."
        confirm="Forget"
        destructive
        busy={busy}
        onConfirm={() => {
          const device = forgetting;
          setForgetting(null);
          if (device) void change("DELETE", `/api/phone/devices/${device.id}`);
        }}
        onClose={() => setForgetting(null)}
      />
    </section>
  );
}
