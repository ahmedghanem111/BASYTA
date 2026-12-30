# البنية التحتية لـ CI/CD (CI/CD Foundation)

تم إعداد ملف `.github/workflows/ci.yml` للتحقق التلقائي عند كل `Push` أو `Pull Request` على `main` و`develop`:
1. `pnpm install --frozen-lockfile`
2. `prisma:validate` و`prisma:generate`
3. `pnpm typecheck`
4. `pnpm lint`
5. `pnpm test`
6. `pnpm build`
