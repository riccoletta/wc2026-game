import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0a0f1a",
        card: "#111827",
        gold: "#e0b340",
        ink: "#eae6df",
        muted: "#6b7280",
      },
    },
  },
  plugins: [],
};
export default config;
