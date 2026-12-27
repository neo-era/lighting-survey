#!/usr/bin/env bash
# Mạng egress của khu app (bridge lvp-egress): CHỈ được ra Internet cổng 443 (+53 DNS).
# Chặn LAN, WireGuard, mạng Docker (CSTM) và mọi cổng khác. SMTP 465 mở sau khi có App Password (EGRESS_SMTP=1).
# Áp vào chuỗi riêng LVP-EGRESS, nhảy từ DOCKER-USER (FORWARD) + chặn INPUT. Chạy lặp không sao (dựng lại chuỗi).
set -e
C=LVP-EGRESS
iptables -N $C 2>/dev/null || iptables -F $C
iptables -A $C -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 127.0.0.0/8 224.0.0.0/4; do
  iptables -A $C -d "$net" -j DROP
done
iptables -A $C -p tcp --dport 443 -j RETURN
iptables -A $C -p udp --dport 53 -j RETURN
iptables -A $C -p tcp --dport 53 -j RETURN
[ "${EGRESS_SMTP:-0}" = 1 ] && iptables -A $C -p tcp --dport 465 -j RETURN
iptables -A $C -j DROP
# bỏ luật cũ (từng nhảy thẳng DROP theo dải) rồi đặt bước nhảy lên đầu DOCKER-USER
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
  while iptables -D DOCKER-USER -i lvp-egress -d "$net" -j DROP 2>/dev/null; do :; done
done
iptables -C DOCKER-USER -i lvp-egress -j $C 2>/dev/null || iptables -I DOCKER-USER -i lvp-egress -j $C
iptables -C INPUT -i lvp-egress -j DROP 2>/dev/null || iptables -I INPUT -i lvp-egress -j DROP
echo "egress-fw: đã áp (443, 53$([ "${EGRESS_SMTP:-0}" = 1 ] && echo ', 465'))"
