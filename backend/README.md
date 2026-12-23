# IBAN Manager — Yerel sunucu altyapısı

Bu servis, PostgreSQL'i uygulama sahibinin kendi bilgisayarında çalıştırmak üzere hazırlanmıştır. Veritabanı internete açılmaz; yalnızca API sunucusu bağlanır.

## Gereksinimler
- Windows 10/11 veya Linux
- Docker Desktop (PostgreSQL konteyneri için)
- Node.js 20+
- Uzak cihaz erişimi için sabit alan adı ve HTTPS tüneli / güvenli ağ geçidi

## İlk kurulum
1. `backend` klasöründe PowerShell açın ve `./scripts/start-local.ps1` komutunu çalıştırın. Betik `.env` dosyasını güvenli anahtarlarla oluşturur, PostgreSQL'i başlatır, migration'ı uygular ve sunucuyu açar.
2. Güçlü ve birbirinden farklı üç sır üretin:
   - `SESSION_SECRET`: en az 32 rastgele karakter.
   - `IBAN_ENCRYPTION_KEY`: 32 baytlık base64 anahtar.
   - `INITIAL_SETUP_KEY`: tek seferlik kurulum anahtarı.
3. `POSTGRES_PASSWORD` değerini .env içine ekleyin; `DATABASE_URL` aynı parola ile eşleşmelidir.
4. PostgreSQL'i başlatın: `docker compose up -d postgres`
5. Bağımlılıkları yükleyin: `npm install`
6. Şemayı oluşturun: `npm run migrate`
7. API'yi başlatın: `npm start`

## API
- `GET /api/health`
- `GET /api/setup/status`
- `POST /api/setup/initialize` — ilk yönetici hesabı; yalnızca bir kez.
- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET/POST/PUT/DELETE /api/accounts`
- `GET/POST/PUT/DELETE /api/contacts`
- `GET/POST /api/history`
- `GET/POST /api/users` — yönetici

İlk yönetici oluşturulduktan sonra `INITIAL_SETUP_KEY` değerini değiştirin veya kaldırın.

## Güvenlik notları
- IBAN alanı AES-256-GCM ile uygulama katmanında şifrelenir.
- Parolalar Argon2id ile hash'lenir.
- Oturum çerezleri HttpOnly ve SameSite=Lax; production ortamında Secure'dur.
- Login rate-limit, Helmet, Zod doğrulama ve audit log bulunur.
- PostgreSQL yalnızca 127.0.0.1 arayüzüne port yayınlar.
- `.env`, şifreleme anahtarı ve veritabanı parolası Git'e eklenmemelidir.
- İnternete açarken API'yi doğrudan port-forward etmeyin. HTTPS reverse proxy / güvenli tünel kullanın; API ve arayüz aynı güvenilir origin üzerinden sunulmalıdır.
- Yedekler şifreli ve bilgisayardan ayrı güvenli bir diskte tutulmalıdır.

## Mevcut arayüzle entegrasyon
Bu commit backend ve veri katmanının ilk temelini ekler. Mevcut tek dosyalı arayüz hâlâ localStorage kullanır; bu API ile oturum açma ve CRUD senkronizasyonunun arayüze bağlanması ayrı entegrasyon adımıdır. Bu nedenle henüz üretim kullanımı için tamamlanmış sayılmaz.


## Arayüz + API birlikte çalıştırma
Güncel sürümde arayüz Express tarafından aynı origin üzerinden sunulur. Uygulamayı GitHub Pages adresinden değil, yerel sunucudan açın:
- Bu bilgisayarda: `http://localhost:3001`
- Aynı ağdaki cihazlar: sunucu bilgisayarının yerel IP adresi ve `:3001` portu.

Sunucu varsayılan olarak ağ arayüzlerinde dinler (`HOST=0.0.0.0`). Windows Güvenlik Duvarı'nda 3001/TCP erişimini yalnızca güvenilir yerel ağ için açın. İnternet erişimini ayrıca HTTPS tüneli/reverse proxy ile yapılandırın; PostgreSQL portunu kesinlikle internete açmayın.

İlk açılışta yönetici oluşturma ekranı gelir. `.env` içindeki `INITIAL_SETUP_KEY` değerini kullanın. Yönetici hesabı oluşturulduktan sonra bu anahtarı değiştirin veya kaldırın. Sonraki girişlerde e-posta ve parola kullanılır.

Eski tarayıcı sürümündeki kayıtlar yeni sunucuya otomatik taşınmaz. Eski uygulamadan JSON yedeği alın; yeni sunucuya giriş yaptıktan sonra Ayarlar > İçe Aktar ile aktarın. Aktarım sırasında eski IBAN ve kişi kimlikleri yeni sunucu kimliklerine eşlenir.


### Önemli veri güvenliği
- API yanıtları Service Worker tarafından önbelleğe alınmaz; IBAN verileri PWA cache'ine yazılmaz.
- Tarayıcıda yalnızca görünüm tercihleri tutulur; IBAN ve kişi kayıtları sunucu API'sinden yüklenir.
- Ortak işlem geçmişini yalnızca yönetici silebilir.
