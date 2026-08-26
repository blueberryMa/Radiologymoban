/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        clinic: {
          50: '#eef6ff',
          100: '#d9ebff',
          200: '#bcdcff',
          300: '#8ec6ff',
          400: '#59a6ff',
          500: '#3282f6',
          600: '#1f63eb',
          700: '#1a4fd8',
          800: '#1c42af',
          900: '#1c3a8a',
        },
      },
    },
  },
  plugins: [],
}
