import React from "react";
import { Dumbbell, Flame, Home, Mountain, Waves } from "lucide-react";
import type { WorkoutCategory } from "@/db/schema";

export interface SportIconProps {
  category: WorkoutCategory;
  size?: number;
  className?: string;
  strokeWidth?: number;
}

export const SPORT_CATEGORY_IDS: readonly WorkoutCategory[] = [
  "gym",
  "cardio",
  "pilates",
  "yoga",
  "hike",
  "climb",
  "racket",
  "swim",
  "dance",
  "home",
] as const;

function PilatesRingIcon({
  size,
  className,
  strokeWidth = 2,
}: {
  size: number;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
      <path d="M2.5 9.5v5" />
      <path d="M21.5 9.5v5" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

function YogaLotusIcon({
  size,
  className,
  strokeWidth = 2,
}: {
  size: number;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 4c2.4 3.2 3.2 6.4 0 11-3.2-4.6-2.4-7.8 0-11Z" />
      <path d="M12 15c-3.8-.4-6.8-2.8-7.5-6.5 3.3.5 5.8 2.4 7.5 6.5Z" />
      <path d="M12 15c3.8-.4 6.8-2.8 7.5-6.5-3.3.5-5.8 2.4-7.5 6.5Z" />
      <path d="M5 18.5c2.2 1 4.6 1.5 7 1.5s4.8-.5 7-1.5" />
    </svg>
  );
}

function ClimbCarabinerIcon({
  size,
  className,
  strokeWidth = 2,
}: {
  size: number;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M14.5 3.5a4.5 4.5 0 0 1 3.2 7.7l-6.5 6.5a4.5 4.5 0 1 1-6.4-6.4l3-3" />
      <path d="m10 6 4.5-2.5" />
      <path d="m12.5 8.5 3 3" />
    </svg>
  );
}

function RacketIcon({
  size,
  className,
  strokeWidth = 2,
}: {
  size: number;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="14" cy="9.5" rx="5.5" ry="6.5" transform="rotate(40 14 9.5)" />
      <path d="m9.5 14-5 5" />
      <path d="m3.5 18 2.5 2.5" />
      <path d="M12.5 7.5v4" />
      <path d="M11.5 9.5h4" />
    </svg>
  );
}

function BoxingActionIcon({
  size,
  className,
  strokeWidth = 2,
}: {
  size: number;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M7 10V7.5A4.5 4.5 0 0 1 11.5 3h3A4.5 4.5 0 0 1 19 7.5V12a4 4 0 0 1-4 4H9a2 2 0 0 1-2-2v-4Z" />
      <path d="M7 11H5.5a2 2 0 0 0-2 2v.5a2 2 0 0 0 2 2H8" />
      <path d="M8 16v3.5a1.5 1.5 0 0 0 1.5 1.5h5a1.5 1.5 0 0 0 1.5-1.5V16" />
    </svg>
  );
}

export function SportIcon({
  category,
  size = 20,
  className,
  strokeWidth = 2,
}: SportIconProps) {
  switch (category) {
    case "gym":
      return <Dumbbell size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
    case "cardio":
      return <Flame size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
    case "pilates":
      return <PilatesRingIcon size={size} strokeWidth={strokeWidth} className={className} />;
    case "yoga":
      return <YogaLotusIcon size={size} strokeWidth={strokeWidth} className={className} />;
    case "hike":
      return <Mountain size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
    case "climb":
      return <ClimbCarabinerIcon size={size} strokeWidth={strokeWidth} className={className} />;
    case "racket":
      return <RacketIcon size={size} strokeWidth={strokeWidth} className={className} />;
    case "swim":
      return <Waves size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
    case "dance":
      return <BoxingActionIcon size={size} strokeWidth={strokeWidth} className={className} />;
    case "home":
      return <Home size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
    default:
      return <Dumbbell size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
  }
}
