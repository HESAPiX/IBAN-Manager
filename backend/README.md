# IBAN Manager — Yerel sunucu altyapısı

Bu servis, PostgreSQL'i uygulama sahibinin kendi bilgisayarında çalıştırmak üzere hazırlanmıştır. Veritabanı internete açılmaz; yalnızca API sunucusu bağlanır.

## Gereksinimler
- Windows 10/11 veya Linux
- Docker Desktop (PostgreSQL konteyneri için)
- Node.js 20+
- Uzak cihaz erişimi için sabit alan adı ve HTTPS tüneli / güvenli ağ geçidi

## İlk kurulum
1. Node.js 20+ ve Docker Desktop kurulu olsun.
2. `backend` klasöründe PowerShell açın.
3. `./scripts/start-local.ps1` komutunu çalıştırın. Betik güvenli anahtarlar içeren `.env` dosyasını oluşturur, PostgreSQL'i başlatır, migration'ı uygular ve API'yi başlatır.
4. Betiğin ekranda gösterdiği `INITIAL_SETUP_KEY` değerini ilk açılışta yönetici hesabı oluşturma ekranına girin.
5. Yönetici hesabı için e-posta ve en az 12 karakterli bir parola belirleyin.

## API
- `GET /api/health`
- `GET /api/setup/status`
- `POST /api/setup/initialize` — ilk yönetici hesabı; yalnızca bir kez.
- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET/POST/PUT/DELETE /api/accounts`
- `GET/POST/PUT/DELETE /api/contacts`
- `GET/POST/DELETE /api/history` (DELETE yalnızca yönetici)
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
