#!/bin/bash
# Çift tıkla: Adobe Portfolio'yu hemen kontrol et (normalde Mac'in 4 saatte bir kendisi yapar).
# Değişiklik varsa GitHub'a gönderilir ve canlı site birkaç dakika içinde güncellenir.
BASE="$HOME/Library/Application Support/omer-portfolio-sync"
echo "Ömer İğci portfolyo — Adobe senkronizasyonu"
echo "-------------------------------------------"
if [ -x "$BASE/run.sh" ]; then
  /bin/bash "$BASE/run.sh"
  awk '/^=== /{buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}' "$BASE/sync.log"
else
  echo "Otomatik senkron kurulu değil; sadece bu klasörde çalıştırılıyor."
  cd "$(dirname "$0")" && python3 -I tools/sync.py
fi
cd "$(dirname "$0")" && git pull -q --rebase 2>/dev/null
echo
echo "Canlı site: https://guerillaomer-blip.github.io/omer-portfolio/"
read -n 1 -s -r -p "Kapatmak için bir tuşa bas…"
