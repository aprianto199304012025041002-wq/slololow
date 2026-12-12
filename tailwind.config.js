/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./public/**/*.html', './public/**/*.js'],
  theme: {
    extend: {
      colors: {
        surface: '#0a0f1e',
        card:    '#111827',
        border:  '#1f2937',
        muted:   '#374151',
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', '"Fira Code"', 'monospace'],
      },
    },
  },
  plugins: [],
  safelist: [
    // Colors used dynamically in JS template literals
    { pattern: /^(bg|text|border|ring)-(gray|red|green|teal|indigo|violet|amber|yellow|orange|blue|emerald)-(100|200|300|400|500|600|700|800|900|950)$/ },
    { pattern: /^(bg|border)-(indigo|red|green|gray|teal|violet|amber|yellow|orange|emerald)-(400|500|600|700|800|900|950)\/(10|20|30|40|50)$/ },
    // Custom color utilities with opacity modifiers
    { pattern: /^(bg|border|text)-(surface|card|border|muted)(\/\d+)?$/ },
    // Arbitrary color values
    'bg-[#0a0f1e]', 'bg-[#0d1117]', 'bg-[#0d1521]', 'bg-[#111827]',
    'bg-[#1a2235]', 'bg-[#1f2937]', 'bg-[#1f2d45]',
    'border-[#0d1521]', 'border-[#1f2937]', 'border-[#374151]',
  ],
}
