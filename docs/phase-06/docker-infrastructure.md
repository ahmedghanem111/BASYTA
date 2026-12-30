# البنية التحتية لـ Docker (Docker Infrastructure)

تم تصميم `docker-compose.yml` ليكون معزولًا تمامًا عن أي خدمات PostgreSQL أو MongoDB على جهاز المطور:

| الخدمة | الصورة | المنفذ المحلي (Loopback فقط) | الشبكة الداخلية |
|---|---|---|---|
| `postgres` (`basyta-postgres`) | `postgis/postgis:16-3.4-alpine` | `127.0.0.1:5435 -> 5432` | `basyta_internal` |
| `api` (`basyta-api`) | `apps/api/Dockerfile` | `127.0.0.1:4100 -> 4100` | `basyta_internal` |

- **قرار إزالة Redis من Phase 06:** تمت إزالة خدمة `redis` من `docker-compose.yml` في `Phase 06` لعدم وجود أي وحدة أو كود يعتمد عليها حاليًا في مرحلة التأسيس (التزامًا بقاعدة "الخدمات المساعدة الضرورية فقط")، على أن تُضاف لاحقًا عند تنفيذ `Rate Limiting` في `Phase 07` و`Socket.IO Adapter` في `Phase 11`.
- **الأمان:** قاعدة البيانات مربوطة على `127.0.0.1:5435` فقط وغير مكشوفة على الشبكة العامة، وتعتمد بيانات الدخول على متغيرات `.env` دون كلمات مرور افتراضية في الـ Compose.
- **الأوامر:**
  - التشغيل: `docker compose up -d`
  - الإيقاف: `docker compose down`
  - إعادة التشغيل: `docker compose restart`
