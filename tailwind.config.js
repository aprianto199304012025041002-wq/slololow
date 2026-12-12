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
    // Dynamic color classes in JS template literals
    { pattern: /^(bg|text|border|ring)-(gray|red|green|teal|indigo|violet|amber|yellow|orange|blue|emerald)-(100|200|300|400|500|600|700|800|900|950)$/ },
    // Opacity modifier combos actually used in HTML/JS
    'bg-amber-950/40', 'bg-gray-700/50',
    'bg-green-900/20', 'bg-green-900/30', 'bg-green-900/50',
    'bg-red-900/30', 'bg-red-900/40', 'bg-red-950/40',
    'bg-teal-900/50', 'bg-yellow-900/20',
    'border-amber-800/50', 'border-green-800/40', 'border-green-800/50',
    'border-violet-900/50', 'hover:text-violet-300', 'hover:text-indigo-300',
    'border-indigo-900/50', 'border-orange-900/50',
    'border-red-800/50', 'border-red-900/50',
    'text-red-400/60', 'text-red-400/80', 'text-red-500/70',
    // hover + opacity
    'hover:bg-muted/40', 'hover:bg-surface/40', 'hover:bg-surface/50',
    'hover:bg-white/5', 'hover:bg-white/10',
    // Custom color base + opacity
    { pattern: /^(bg|border|text)-(surface|card|border|muted)(\/\d+)?$/ },
    // Arbitrary color values
    'bg-[#0a0f1e]', 'bg-[#0d1117]', 'bg-[#0d1521]', 'bg-[#111827]',
    'bg-[#1a2235]', 'bg-[#1f2937]', 'bg-[#1f2d45]',
    'border-[#0d1521]', 'border-[#1f2937]', 'border-[#374151]',
  ],
}
