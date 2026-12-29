/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        cinema: {
          bg: '#09090d',
          surface: '#12121a',
          elevated: '#191924',
          border: 'rgba(255, 255, 255, 0.08)',
          accent: '#e50914',
          accentHover: '#f6121d',
        },
      },
      keyframes: {
        floatUp: {
          '0%': { transform: 'translateY(0) scale(0.85)', opacity: '0' },
          '15%': { transform: 'translateY(-24px) scale(1.15)', opacity: '1' },
          '80%': { opacity: '0.95' },
          '100%': { transform: 'translateY(-260px) scale(1)', opacity: '0' },
        },
      },
      animation: {
        floatUp: 'floatUp 2.6s cubic-bezier(0.22, 1, 0.36, 1) forwards',
      },
    },
  },
  plugins: [],
};
