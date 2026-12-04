/**
 * App-wide commands sent from the command palette to whichever screen can act on them.
 * The chat workspace listens for these; other pages navigate to the chat first.
 */
export type AppCommand =
  | { type: "new-chat" }
  | { type: "open-chat"; id: string }
  | { type: "toggle-panel" }
  | { type: "shortcuts" }
  | { type: "export"; format: "markdown" | "pdf" };

const EVENT = "pluto:command";

export function sendCommand(command: AppCommand): void {
  window.dispatchEvent(new CustomEvent<AppCommand>(EVENT, { detail: command }));
}

export function onCommand(handler: (command: AppCommand) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<AppCommand>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
