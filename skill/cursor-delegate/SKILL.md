---
name: cursor-delegate
description: Delegates coding work to the Cursor CLI agent (cursor-agent) running headless on this machine, picking a Cursor model tier by task size to save Claude Code tokens, then reviews the result cheaply. Use automatically for small edits, codebase exploration questions, and for implementing plans that Claude Code has already written; keep planning, root-cause debugging, review and integration in Claude Code. Türkçe: küçük işi Cursor'a ver, Cursor'la yap, token tasarrufu.
---

# Cursor'a iş devretme (token tasarruflu)

Kullanıcı VS Code'da Claude Code ile çalışır. Claude Code'un token'ları pahalı ve sınırlı, bu yüzden düşünme işini (plan, karar, kontrol) yapar. Bol token yiyen okuma ve yazma işleri `cursor-agent` ile Cursor'daki uygun modele gider.

## Kim ne yapar
| İş | Kim | Cursor modeli |
|---|---|---|
| Kod tabanını keşfetme: "X nerede, nasıl çalışıyor?" | Cursor (`--mode ask`) | `composer-2.5-fast` |
| Mekanik değişiklik: yeniden adlandırma, format, tip, docstring, boilerplate, basit test | Cursor | `composer-2.5-fast` |
| Yeri belli küçük hata, tek özelliğin 1-3 dosyalık uygulaması | Cursor | `claude-sonnet-5-5-medium` |
| Claude Code'un yazdığı ayrıntılı planın uygulanması (büyük özellik) | Cursor, adım adım | `claude-sonnet-5-5-high` |
| Çok zor ve uzun uygulama, kullanıcı Claude Code kotasını korumak istiyorsa | Cursor | `claude-fable-5-2-high` (aşağıdaki nota bak) |
| Plan, mimari, kök neden analizi, kontrol, entegrasyon, git/PR/deploy, skill/MCP işleri | Claude Code | — |

Kurallar:
- En ucuz yeterli modelden başla. Cursor başarısız olursa bir üst seviyeyle bir kez daha dene. Yine olmazsa işi burada yap.
- **Fable (NO ZDR):** Cursor, Fable'a gönderilen veriler için sıfır veri saklama garantisi vermiyor. Gizli, müşteriye ait ya da hassas kodda Fable kullanma.
- Kullanıcı bir model ya da "burada yap / Cursor'a ver" derse ona uy.

## Büyük işlerde örüntü: burada planla, orada uygula
1. Gereken bağlamı topla. Keşfi de Cursor'a sordurabilirsin.
2. Planı burada yaz: dosyalar, arayüzler, adımlar, kabul ölçütleri.
3. Her adımı ayrı bir Cursor çağrısıyla uygulat. Bağımsız adımlar paralel gidebilir, ama aynı dosyaya dokunan iki adım asla aynı anda çalışmaz.
4. Her adımdan sonra ucuz kontrol yap (aşağıda). Entegrasyonu ve son testleri burada yap.

## Komut
Her zaman `cursor-run.js` sarmalayıcısını kullan. Bu betik işi VS Code'daki "Ajan Paneli"ne bildirir, token kullanımını kaydeder ve Cursor'un cevabını düz metin olarak yazdırır. Prompt'u stdin'den ver (Bash, heredoc ile tırnak sorunu olmaz):

```bash
node ~/.claude/agent-panel/cursor-run.js --model <model> --workspace "<proje klasörü>" --title "<panelde görünecek kısa Türkçe başlık>" <<'EOF'
<görev prompt'u>
EOF
```
- Salt okuma soruları için `--ask` ekle (yoksa düzenleme modunda, `--force` ile çalışır).
- `--title` kısa olsun (en fazla ~60 karakter), kullanıcı panelde bunu görür.
- 1-2 dakikadan uzun sürecek işleri `run_in_background: true` ile çalıştır.
- Çıkış kodu 0 değilse iş başarısız olmuştur (stderr'e bak).

## Prompt yazma (Cursor'un bu konuşmadan haberi yok)
- Hangi dosya(lar), tam olarak ne değişecek, neye dokunulmayacak, projenin kuralları, test komutu
- "Sadece bu dosyaları değiştir"
- Çıktıyı kısalt: **"Bitince en fazla 5 satırla özetle: değişen dosyalar, ne yaptın, açık kalan sorun. Kod ya da diff yapıştırma."**
- Keşif sorularında: "Sadece dosya yolları, satır numaraları ve 2-3 cümlelik açıklama ver."

## Ucuz kontrol (atlanmaz, ama tüm diff'i okumak zorunlu değil)
1. `git diff --stat`: beklenen dosyalar mı değişti? Kapsam dışı değişiklik varsa geri al.
2. Diff'in yalnızca riskli kısımlarını oku: mantık, güvenlik, public API. Mekanik değişikliklerde birkaç örneğe bakmak yeterli.
3. Varsa ilgili testi/lint'i çalıştır. Çıktının yalnızca sonunu ya da hatalarını oku.
4. Kullanıcıya tek satırla rapor ver: "Cursor (<model>) yaptı: … — kontrol: …".

## Güvenlik
- Git'te commit edilmemiş önemli değişiklik varken büyük bir işi devretmeden önce kullanıcıya commit atmasını öner.
- Cursor'a silme, push, deploy ya da gizli bilgi (.env, anahtarlar) içeren dosyaları düzenleme işi verme.
- Giriş ya da ağ hatası olursa işi burada yap ve kullanıcıya söyle.
