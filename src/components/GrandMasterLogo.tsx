import React from "react";

interface GrandMasterCrestProps {
  className?: string;
  size?: "sm" | "md" | "lg";
}

/**
 * Vector emblem of the GrandMaster logo:
 * Geometric 3-peak crown above the angular shield "GM" monogram.
 */
export function GrandMasterCrest({
  className = "",
  size = "md",
}: GrandMasterCrestProps) {
  const dimensions =
    size === "sm"
      ? "h-9 w-9"
      : size === "lg"
        ? "h-14 w-14"
        : "h-11 w-11";

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#c59b27]/45 bg-gradient-to-br from-[#232329] via-[#16161a] to-[#0d0d10] shadow-md ${dimensions} ${className}`}
      title="GrandMaster · Calidad · Estilo · Elegancia"
    >
      <svg
        viewBox="0 0 100 110"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-[82%] w-[82%]"
      >
        <defs>
          <linearGradient id="gm-metal" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="45%" stopColor="#E4E4E7" />
            <stop offset="75%" stopColor="#D4AF37" />
            <stop offset="100%" stopColor="#F5F3EE" />
          </linearGradient>
        </defs>
        {/* Geometric Crown */}
        <path
          d="M27 31L22 14L41 25L50 9L60 25L78 14L73 31H58L50 18L44 26L48 29L43 32L31 23L33 28H40L38 31H27Z"
          fill="url(#gm-metal)"
        />
        {/* Left Shield G */}
        <path
          d="M17 38H47V49H28V74L39 84V63H31V53H49V101L17 77V38Z"
          fill="url(#gm-metal)"
        />
        {/* Right Shield M */}
        <path
          d="M53 38H63L70 51L77 38H87V84L77 92V56L70 68L63 56V94L53 101V38Z"
          fill="url(#gm-metal)"
        />
      </svg>
    </div>
  );
}
