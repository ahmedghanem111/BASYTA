# تأسيس لوحة الإدارة (Admin Web Foundation)

تم إعداد `apps/admin-web` باستخدام **React + Vite + TypeScript + Tailwind CSS** على المنفذ `5180`:
- Bootstrap (`src/main.tsx`, `src/App.tsx`) مع `AdminErrorBoundary` و`QueryClientProvider` و`BrowserRouter`.
- Layout أساسي متجاوب (`AdminLayout.tsx`) بـ Sidebar بلون `Navy (#123653)` وخلفيات `#F7F9FC` وكروت بيضاء `#FFFFFF`.
- دعم ديناميكي لـ `RTL` / `LTR` (`document.documentElement.dir`) وتبديل اللغة الفوري من الشريط العلوي.
- مسارات هيكلية فارغة لجميع الأقسام العشرة المعتمدة في `§4.14`.
