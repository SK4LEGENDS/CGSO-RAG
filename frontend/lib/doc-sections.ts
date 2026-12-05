import { SECTIONS as BENCHMARK_SECTIONS } from "@/content/benchmarks";

/*
 * The detail pages and their sections. On these pages the site header shows the page's own
 * sections (with the one in view highlighted) instead of the site-wide links, and a page
 * switcher to move between pages. Each `id` must match a section id on that page.
 */

export interface DocSectionLink {
  id: string;
  label: string;
}

export interface DocPageInfo {
  href: string;
  title: string;
  sections: DocSectionLink[];
}

export const DOC_PAGES: DocPageInfo[] = [
  {
    href: "/how-it-works",
    title: "How it works",
    sections: [
      { id: "flow", label: "Flowchart" },
      { id: "stages", label: "Stages" },
      { id: "confidence", label: "Confidence" },
      { id: "ingest", label: "Documents" },
      { id: "pluto", label: "Pluto V1.0" },
      { id: "storage", label: "Storage & API" },
      { id: "stack", label: "Tech stack" },
      { id: "credits", label: "Credits" },
    ],
  },
  {
    href: "/features",
    title: "Features",
    sections: [
      { id: "pipeline", label: "Answering" },
      { id: "confidence", label: "Confidence" },
      { id: "documents", label: "Documents & security" },
      { id: "model", label: "Pluto V1.0" },
      { id: "workspace", label: "Workspace" },
      { id: "engineering", label: "Engineering" },
    ],
  },
  {
    href: "/benchmarks",
    title: "Benchmarks",
    sections: [
      { id: "findings", label: "At a glance" },
      ...BENCHMARK_SECTIONS.map((section) => ({ id: section.id, label: section.label })),
      { id: "setup", label: "Setup" },
    ],
  },
];

export function docPageFor(pathname: string): DocPageInfo | undefined {
  return DOC_PAGES.find((page) => page.href === pathname);
}
