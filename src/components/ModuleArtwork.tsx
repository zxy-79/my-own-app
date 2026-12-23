import { classNames } from "../utils";

export const moduleArtworkSources = {
  dashboard: "/assets/module-icons/dashboard-v1.webp",
  today: "/assets/module-icons/today-v1.webp",
  dayflow: "/assets/module-icons/dayflow-v1.webp",
  applications: "/assets/module-icons/applications-v1.webp",
  study: "/assets/module-icons/study-v1.webp",
  media: "/assets/module-icons/media-v1.webp",
  development: "/assets/module-icons/development-v1.webp",
  consulting: "/assets/module-icons/consulting-v1.webp",
  fitness: "/assets/module-icons/fitness-v1.webp",
  diet: "/assets/module-icons/diet-v1.webp",
  entertainment: "/assets/module-icons/entertainment-v1.webp",
  finance: "/assets/module-icons/finance-v1.webp",
  settings: "/assets/module-icons/settings-v1.webp",
  knowledge: "/assets/module-icons/study-v1.webp",
} as const;

export type ModuleArtworkName = keyof typeof moduleArtworkSources;

export function ModuleArtwork({ module, label, className, loading = "eager" }: {
  module: ModuleArtworkName;
  label?: string;
  className?: string;
  loading?: "eager" | "lazy";
}) {
  return (
    <img
      className={classNames("module-artwork", className)}
      src={moduleArtworkSources[module]}
      alt={label ?? ""}
      aria-hidden={label ? undefined : true}
      draggable={false}
      decoding="async"
      loading={loading}
    />
  );
}
