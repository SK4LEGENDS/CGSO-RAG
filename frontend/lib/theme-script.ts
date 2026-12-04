// Shared by the server root layout and the client theme hook, so no "use client" here.

export const THEME_STORAGE_KEY = "pluto.theme";

/**
 * Runs before first paint (inlined in the root layout) so a dark-theme reader never sees a
 * flash of the light palette. Kept tiny and dependency-free on purpose.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}")||"system";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";}catch(e){document.documentElement.dataset.theme="light";}})();`;
