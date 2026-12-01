#!/bin/bash
# Çift tıkla: Adobe Portfolio'daki yayındaki içeriği bu siteye çeker.
cd "$(dirname "$0")" || exit 1
echo "Ömer İğci portfolyo — Adobe senkronizasyonu"
echo "-------------------------------------------"
python3 -I tools/sync.py
echo
read -n 1 -s -r -p "Kapatmak için bir tuşa bas…"
