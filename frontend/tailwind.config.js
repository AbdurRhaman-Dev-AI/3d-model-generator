/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#0c0d11',
          panel: '#13151c',
          card: '#1a1d26',
          border: '#252936',
          accent: '#10b981',
        },
      },
    },
  },
  plugins: [],
};
