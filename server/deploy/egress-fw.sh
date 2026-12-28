#!/usr/bin/env bash
# Mạng egress của khu app (bridge lvp-egress): CHỈ được ra Internet cổng 443 (+53 DNS).
# Chặn LAN, WireGuard, mạng Docker (CSTM) và mọi cổng khác. SMTP 465: EGRESS_SMTP=1, hoặc giữ luật đang có / egress-465.sh.
# Áp vào chuỗi riêng LVP-EGRESS, nhảy từ DOCKER-USER (FORWARD) + chặn INPUT. Chạy lặp không sao (dựng lại chuỗi).
set -e
C=LVP-EGRESS
# Cổng 465 (Gmail SMTP — chamcong-sync, acc-mailer): giữ nếu đang mở (lvp-egress-465.service của chamcong chèn lúc khởi động)
# hoặc đã có script egress-465.sh — dựng lại chuỗi KHÔNG được làm mất (sự cố 28/12/2026: deploy-ls xoá luật 465 của chamcong).
SMTP=${EGRESS_SMTP:-0}
iptables -C $C -p tcp --dport 465 -j RETURN 2>/dev/null && SMTP=1
[ -x /opt/lvp-apps/scripts/egress-465.sh ] && SMTP=1
iptables -N $C 2>/dev/null || iptables -F $C
iptables -A $C -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 127.0.0.0/8 224.0.0.0/4; do
  iptables -A $C -d "$net" -j DROP
done
iptables -A $C -p tcp --dport 443 -j RETURN
iptables -A $C -p udp --dport 53 -j RETURN
iptables -A $C -p tcp --dport 53 -j RETURN
[ "$SMTP" = 1 ] && iptables -A $C -p tcp --dport 465 -j RETURN
iptables -A $C -j DROP
# bỏ luật cũ (từng nhảy thẳng DROP theo dải) rồi đặt bước nhảy lên đầu DOCKER-USER
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
  while iptables -D DOCKER-USER -i lvp-egress -d "$net" -j DROP 2>/dev/null; do :; done
done
iptables -C DOCKER-USER -i lvp-egress -j $C 2>/dev/null || iptables -I DOCKER-USER -i lvp-egress -j $C
iptables -C INPUT -i lvp-egress -j DROP 2>/dev/null || iptables -I INPUT -i lvp-egress -j DROP
echo "egress-fw: đã áp (443, 53$([ "$SMTP" = 1 ] && echo ', 465'))"
