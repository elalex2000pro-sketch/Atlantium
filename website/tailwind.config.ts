import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx,js,jsx,mdx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F4F7FB',
        ink: '#0B1220',
        cobalt: {
          DEFAULT: '#1D5EFF',
          dark: '#1447CC',
          soft: '#EBF2FF',
        },
        sapphire: {
          950: '#07112E',
          900: '#0A1638',
          800: '#102454',
          700: '#17347A',
        },
        cyanGlow: '#38BDF8',
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      boxShadow: {
        glass: '0 20px 60px -24px rgba(15, 23, 42, 0.14), 0 1px 0 rgba(255, 255, 255, 0.85) inset',
        'glass-lg': '0 40px 100px -30px rgba(10, 22, 56, 0.22), 0 1px 0 rgba(255, 255, 255, 0.9) inset',
        'glass-nav': '0 12px 40px -16px rgba(15, 23, 42, 0.14), 0 1px 0 rgba(255, 255, 255, 0.9) inset',
        cobalt: '0 14px 34px -10px rgba(29, 94, 255, 0.5)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
    },
  },
  plugins: [],
};

export default config;
