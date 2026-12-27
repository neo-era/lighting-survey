#!/usr/bin/env bash
# Mạng egress của khu app (bridge lvp-egress): chỉ được ra Internet — chặn LAN, WireGuard, mạng Docker (CSTM).
# Áp vào chuỗi DOCKER-USER (FORWARD, gồm cả cổng CSTM qua DNAT) + INPUT (dịch vụ trên máy chủ). Chạy lặp không sao.
set -e
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
  iptables -C DOCKER-USER -i lvp-egress -d "$net" -j DROP 2>/dev/null || iptables -I DOCKER-USER -i lvp-egress -d "$net" -j DROP
done
iptables -C INPUT -i lvp-egress -j DROP 2>/dev/null || iptables -I INPUT -i lvp-egress -j DROP
echo "egress-fw: đã áp"
