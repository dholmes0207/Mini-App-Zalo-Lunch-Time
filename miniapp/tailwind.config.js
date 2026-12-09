module.exports = {
  darkMode: ["selector", '[zaui-theme="dark"]'],
  purge: {
    enabled: true,
    content: ["./src/**/*.{js,jsx,ts,tsx,vue}"],
  },
  theme: {
    extend: {
      colors: {
        // Brand: the orange of the rice-bowl icon.
        brand: { 50: "#FFF3EC", 100: "#FFE2D2", 200: "#FFC3A3", 500: "#F0582A", 600: "#D9461A", 700: "#B23812" },
        cream: "#FBF6F1",
        ink: { DEFAULT: "#24170F", soft: "#6E625A", faint: "#A2958B" },
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["Roboto Mono", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(36,23,15,0.04), 0 8px 24px -12px rgba(36,23,15,0.14)",
        lift: "0 10px 30px -10px rgba(240,88,42,0.45)",
      },
      borderRadius: { "2.5xl": "20px" },
    },
  },
};
