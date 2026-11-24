import type { Config } from "tailwindcss";

const config = {
  darkMode: ["class"],
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: {
          DEFAULT: "hsl(var(--border))",
          strong: "hsl(var(--border-strong))",
        },
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        focus: "hsl(var(--focus))",
        background: "hsl(var(--background))",
        foreground: {
          DEFAULT: "hsl(var(--foreground))",
          muted: "hsl(var(--foreground-muted))",
        },
        surface: {
          DEFAULT: "hsl(var(--surface))",
          raised: "hsl(var(--surface-raised))",
          sunken: "hsl(var(--surface-sunken))",
        },
        rail: {
          DEFAULT: "hsl(var(--rail))",
          foreground: "hsl(var(--rail-foreground))",
          muted: "hsl(var(--rail-muted))",
          hover: "hsl(var(--rail-hover))",
          active: "hsl(var(--rail-active))",
          border: "hsl(var(--rail-border))",
        },
        hover: "hsl(var(--hover))",
        selected: "hsl(var(--selected))",
        disabled: {
          DEFAULT: "hsl(var(--disabled))",
          foreground: "hsl(var(--disabled-foreground))",
        },
        overlay: "hsl(var(--overlay))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
          text: "hsl(var(--primary-text))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
          muted: "hsl(var(--destructive-muted))",
          "muted-foreground": "hsl(var(--destructive-muted-foreground))",
        },
        danger: {
          subtle: "hsl(var(--danger-subtle))",
          text: "hsl(var(--danger-text))",
          icon: "hsl(var(--danger-icon))",
          border: "hsl(var(--danger-border))",
          solid: "hsl(var(--danger-solid))",
          "solid-foreground": "hsl(var(--danger-solid-foreground))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
          muted: "hsl(var(--success-muted))",
          "muted-foreground": "hsl(var(--success-muted-foreground))",
          subtle: "hsl(var(--success-subtle))",
          text: "hsl(var(--success-text))",
          icon: "hsl(var(--success-icon))",
          border: "hsl(var(--success-border))",
          solid: "hsl(var(--success-solid))",
          "solid-foreground": "hsl(var(--success-solid-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
          muted: "hsl(var(--warning-muted))",
          "muted-foreground": "hsl(var(--warning-muted-foreground))",
          subtle: "hsl(var(--warning-subtle))",
          text: "hsl(var(--warning-text))",
          icon: "hsl(var(--warning-icon))",
          border: "hsl(var(--warning-border))",
          solid: "hsl(var(--warning-solid))",
          "solid-foreground": "hsl(var(--warning-solid-foreground))",
        },
        info: {
          DEFAULT: "hsl(var(--info))",
          foreground: "hsl(var(--info-foreground))",
          muted: "hsl(var(--info-muted))",
          "muted-foreground": "hsl(var(--info-muted-foreground))",
          subtle: "hsl(var(--info-subtle))",
          text: "hsl(var(--info-text))",
          icon: "hsl(var(--info-icon))",
          border: "hsl(var(--info-border))",
          solid: "hsl(var(--info-solid))",
          "solid-foreground": "hsl(var(--info-solid-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "IBM Plex Sans", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
        mono: ["ui-monospace", "SF Mono", "Menlo", "Consolas", "monospace"],
      },
      fontSize: {
        display: ["2.25rem", { lineHeight: "2.75rem", letterSpacing: "-0.02em", fontWeight: "600" }],
        h1: ["1.75rem", { lineHeight: "2.25rem", letterSpacing: "-0.015em", fontWeight: "600" }],
        h2: ["1.25rem", { lineHeight: "1.75rem", letterSpacing: "-0.01em", fontWeight: "600" }],
        h3: ["1rem", { lineHeight: "1.5rem", fontWeight: "600" }],
        "body-sm": ["0.8125rem", { lineHeight: "1.125rem" }],
        caption: ["0.75rem", { lineHeight: "1rem" }],
        "label-sm": ["0.75rem", { lineHeight: "1rem", letterSpacing: "0.01em", fontWeight: "500" }],
        overline: ["0.75rem", { lineHeight: "1rem", fontWeight: "600" }],
        "data-lg": ["1.75rem", { lineHeight: "2rem", letterSpacing: "-0.01em", fontWeight: "600" }],
        "data-md": ["1.25rem", { lineHeight: "1.75rem", fontWeight: "600" }],
      },
      boxShadow: {
        "elev-1": "var(--elevation-1)",
        "elev-2": "var(--elevation-2)",
        "elev-3": "var(--elevation-3)",
      },
      minHeight: { touch: "44px" },
      minWidth: { touch: "44px" },
      height: { "control-sm": "32px", "control-md": "36px", "control-lg": "40px", touch: "44px" },
      transitionDuration: {
        fast: "var(--duration-fast)",
        normal: "var(--duration-normal)",
        slow: "var(--duration-slow)",
      },
      transitionTimingFunction: {
        standard: "var(--ease-standard)",
        exit: "var(--ease-exit)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xl: "12px",
      },
      keyframes: {
        "toast-in": { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "toast-out": { from: { opacity: "1", transform: "translateY(0)" }, to: { opacity: "0", transform: "translateY(12px)" } },
        "toast-progress": { from: { transform: "scaleX(1)" }, to: { transform: "scaleX(0)" } },
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "toast-in": "toast-in var(--duration-normal) var(--ease-standard) both",
        "toast-out": "toast-out var(--duration-fast) var(--ease-exit) both",
        "accordion-down": "accordion-down var(--duration-normal) var(--ease-standard)",
        "accordion-up": "accordion-up var(--duration-normal) var(--ease-exit)",
      },
    },
  },
  plugins: [],
} satisfies Config;

export default config;
