"use client";

import type { ComponentProps } from "react";
import type { DossierOpeningRow } from "@/src/lib/prep/dossier-openings";
import { WeaponSearchSection } from "./WeaponSearchSection";

export function DossierOpeningWeapons({ row, ...props }: Omit<ComponentProps<typeof WeaponSearchSection>,
  "opening" | "mainLine" | "eco" | "atPosition"> & { row: DossierOpeningRow }) {
  return <WeaponSearchSection {...props} opening={row.key} mainLine={row.line} eco={row.eco} />;
}
