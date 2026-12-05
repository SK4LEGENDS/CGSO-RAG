"use client";

import type { IconType } from "react-icons";
import {
  SiAmd,
  SiApachearrow,
  SiFastapi,
  SiFramer,
  SiGooglechrome,
  SiHuggingface,
  SiKaggle,
  SiMarkdown,
  SiMistralai,
  SiNextdotjs,
  SiNumpy,
  SiPrettier,
  SiPydantic,
  SiPytest,
  SiPython,
  SiPytorch,
  SiQwen,
  SiReact,
  SiRuff,
  SiTailwindcss,
  SiTypescript,
  SiVulkan,
  SiZod,
} from "react-icons/si";
import { motion, useReducedMotion } from "framer-motion";

/*
 * The tools and models CGSO-RAG runs on, as a wall of logo tiles: a diamond of columns on wide
 * screens, a wrapped grid on phones. Logos are drawn in the brand navy (coral on hover) instead
 * of their own colours, so the wall sits in the page's palette. Tools without a published logo
 * (llama.cpp, LanceDB, Unsloth, our own models) are in the detailed list below the wall.
 */

const TOOLS: { name: string; icon: IconType }[] = [
  { name: "Qwen", icon: SiQwen },
  { name: "Mistral", icon: SiMistralai },
  { name: "Hugging Face", icon: SiHuggingface },
  { name: "PyTorch", icon: SiPytorch },
  { name: "Vulkan", icon: SiVulkan },
  { name: "AMD Radeon", icon: SiAmd },
  { name: "Kaggle", icon: SiKaggle },
  { name: "NumPy", icon: SiNumpy },
  { name: "Python", icon: SiPython },
  { name: "FastAPI", icon: SiFastapi },
  { name: "Pydantic", icon: SiPydantic },
  { name: "Apache Arrow", icon: SiApachearrow },
  { name: "pytest", icon: SiPytest },
  { name: "Next.js", icon: SiNextdotjs },
  { name: "React", icon: SiReact },
  { name: "TypeScript", icon: SiTypescript },
  { name: "Ruff", icon: SiRuff },
  { name: "Tailwind CSS", icon: SiTailwindcss },
  { name: "Framer", icon: SiFramer },
  { name: "Markdown", icon: SiMarkdown },
  { name: "Zod", icon: SiZod },
  { name: "Prettier", icon: SiPrettier },
  { name: "Chrome", icon: SiGooglechrome },
];

/** Indices into TOOLS per column: models on the left, backend in the middle, web app on the right. */
const COLUMNS = [
  [0, 1],
  [2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12, 13],
  [14, 15, 16, 17],
  [18, 19, 20],
  [21, 22],
];

function Tile({ tool }: { tool: (typeof TOOLS)[number] }) {
  const Icon = tool.icon;
  return (
    <li className="group flex size-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-2xl border border-bone/90 bg-surface shadow-[inset_0_0_0_1px_rgba(255,255,255,0.6),0_1px_2px_-1px_rgba(16,24,48,0.08),0_2px_6px_0_rgba(16,24,48,0.06)] transition-colors hover:border-coral/40 sm:size-20 lg:size-[5.5rem]">
      <Icon aria-hidden="true" className="size-6 text-navy/80 transition-colors group-hover:text-coral sm:size-7 lg:size-8" />
      <span className="max-w-full truncate px-1 text-[9px] font-medium text-ink-muted sm:text-[10px]">{tool.name}</span>
    </li>
  );
}

export function StackWall() {
  const reduce = useReducedMotion();
  const enter = (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 14 },
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true, margin: "-60px" },
          transition: { duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] as const },
        };

  return (
    <div className="mb-10">
      {/* phones and tablets: wrapped grid */}
      <motion.ul {...enter(0)} aria-label="Tools and models" className="flex flex-wrap justify-center gap-3 md:hidden">
        {TOOLS.map((tool) => (
          <Tile key={tool.name} tool={tool} />
        ))}
      </motion.ul>

      {/* wide screens: diamond of columns */}
      <div aria-label="Tools and models" role="group" className="hidden items-center justify-center gap-3 md:flex lg:gap-4">
        {COLUMNS.map((column, index) => (
          <motion.ul key={index} {...enter(0.06 * Math.abs(index - 3))} className="flex flex-col gap-3 lg:gap-4">
            {column.map((toolIndex) => (
              <Tile key={TOOLS[toolIndex].name} tool={TOOLS[toolIndex]} />
            ))}
          </motion.ul>
        ))}
      </div>

      <p className="mx-auto mt-8 max-w-xl text-center text-sm leading-relaxed text-navy/65">
        Open models, a Python backend and a Next.js front end, all running on one laptop. The full list, with versions and
        what each piece does, follows.
      </p>
    </div>
  );
}
