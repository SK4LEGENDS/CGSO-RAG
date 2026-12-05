"use client";

import { createAvatar } from "@bible-strong/avatar-react";
import strobi from "@/components/auth/strobi.avatar.json";

/**
 * Strobi, the sign-in avatar exported from Avatar Lab (strobi.avatar.json), drawn by
 * @bible-strong/avatar-react. The package reads `window` while rendering, so this module is
 * only ever loaded in the browser (see AuthAvatar's dynamic import).
 */
export const Strobi = createAvatar(strobi);
