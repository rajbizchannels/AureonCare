/** @type {import('tailwindcss').Config} */
module.exports = {
  // `dark:` variants follow the app's theme toggle (AppContext sets the class on <html>),
  // not the operating system's colour scheme.
  darkMode: 'class',
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
    "./public/index.html",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
}