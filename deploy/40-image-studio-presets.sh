#!/bin/sh
set -eu

if [ -z "${KLONG_TEST_OUT_DIR:-}" ]; then
  mkdir -p /etc/klong
fi

RPM="${KLONG_PRESET_RPM:-6}"
case "$RPM" in
  ''|*[!0-9]*) RPM=6 ;;
esac
if [ "$RPM" -lt 1 ]; then RPM=1; fi
if [ "$RPM" -gt 600 ]; then RPM=600; fi

MAX_CONC="${KLONG_PRESET_CONCURRENCY:-1}"
case "$MAX_CONC" in
  ''|*[!0-9]*) MAX_CONC=1 ;;
esac
if [ "$MAX_CONC" -lt 1 ]; then MAX_CONC=1; fi
if [ "$MAX_CONC" -gt 8 ]; then MAX_CONC=8; fi

# Use awk with ENVIRON to safely emit both /etc/klong/presets.json (zero secrets)
# and /etc/nginx/conf.d/default.conf (server-side Authorization injection + IP rate limit).
RPM="$RPM" MAX_CONC="$MAX_CONC" OUT_DIR="${KLONG_TEST_OUT_DIR:-}" awk -v sq="'" '
function trim(s) {
  sub(/^[ \t\r\n]+/, "", s)
  sub(/[ \t\r\n]+$/, "", s)
  return s
}
function strip_base_url(u,    tmp) {
  tmp = trim(u)
  if (tmp == "") tmp = "https://api.aikun.chat"
  sub(/\/+$/, "", tmp)
  if (tolower(substr(tmp, length(tmp) - 2)) == "/v1") {
    tmp = substr(tmp, 1, length(tmp) - 3)
    sub(/\/+$/, "", tmp)
  }
  return tmp
}
function extract_host(u,    rest, slash) {
  rest = u
  sub(/^https?:\/\//, "", rest)
  slash = index(rest, "/")
  if (slash > 0) rest = substr(rest, 1, slash - 1)
  return rest
}
function json_escape(s,    out) {
  out = s
  gsub(/\\/, "\\\\", out)
  gsub(/"/, "\\\"", out)
  gsub(/\r/, "", out)
  gsub(/\n/, "\\n", out)
  gsub(/\t/, "\\t", out)
  return out
}
function nginx_escape(s,    out) {
  out = s
  gsub(/[\r\n]/, "", out)
  gsub(/\\/, "\\\\", out)
  gsub(/"/, "\\\"", out)
  gsub(/\$/, "", out)
  return out
}
BEGIN {
  rpm = ENVIRON["RPM"] + 0
  if (rpm < 1) rpm = 6
  def_conc = ENVIRON["MAX_CONC"] + 0
  if (def_conc < 1) def_conc = 1
  global_url = strip_base_url(ENVIRON["KLONG_BASE_URL"])

  count = 0
  for (i = 1; i <= 20; i++) {
    raw_key = trim(ENVIRON["KLONG_PRESET_" i "_KEY"])
    raw_name = trim(ENVIRON["KLONG_PRESET_" i "_NAME"])
    raw_url = trim(ENVIRON["KLONG_PRESET_" i "_URL"])
    raw_models = trim(ENVIRON["KLONG_PRESET_" i "_MODELS"])
    raw_conc = trim(ENVIRON["KLONG_PRESET_" i "_CONCURRENCY"])

    if (i == 1 && raw_key == "" && trim(ENVIRON["KLONG_API_KEY"]) != "") {
      raw_key = trim(ENVIRON["KLONG_API_KEY"])
      if (raw_name == "") raw_name = trim(ENVIRON["KLONG_KEY_NAME"])
      if (raw_models == "") raw_models = trim(ENVIRON["KLONG_MODELS"])
    }
    if (raw_key == "") continue

    base = strip_base_url(raw_url != "" ? raw_url : global_url)
    if (base !~ /^https?:\/\/[A-Za-z0-9._:-]+(\/[A-Za-z0-9._\/-]*)?$/) continue
    host = extract_host(base)
    if (host == "") continue

    count++
    p_idx[count] = count
    p_key[count] = raw_key
    p_name[count] = (raw_name != "" ? raw_name : ("官方福利 " count))
    p_base[count] = base
    p_host[count] = host
    p_models[count] = raw_models
    p_conc[count] = (raw_conc ~ /^[0-9]+$/ && (raw_conc + 0) >= 1 && (raw_conc + 0) <= 8) ? (raw_conc + 0) : def_conc
  }

  # 1. Write public metadata JSON (strictly NO API keys!)
  out_root = ENVIRON["OUT_DIR"]
  json_file = (out_root != "" ? out_root "/presets.json" : "/etc/klong/presets.json")
  printf "{\n  \"presets\": [" > json_file
  for (j = 1; j <= count; j++) {
    if (j > 1) printf "," >> json_file
    models_json = ""
    n_m = split(p_models[j], m_arr, /[,，;]+/)
    first_m = 1
    for (k = 1; k <= n_m; k++) {
      tok = trim(m_arr[k])
      if (tok == "") continue
      if (!first_m) models_json = models_json ", "
      models_json = models_json "\"" json_escape(tok) "\""
      first_m = 0
    }
    printf "\n    {\"id\": \"preset-%d\", \"name\": \"%s\", \"proxy_base\": \"/api/preset/%d\", \"display_url\": \"%s (服务端安全托管)\", \"allowed_models\": [%s], \"max_concurrency\": %d}", \
      j, json_escape(p_name[j]), j, json_escape(p_base[j]), models_json, p_conc[j] >> json_file
  }
  printf "\n  ]\n}\n" >> json_file
  close(json_file)

  # 2. Write Nginx configuration
  conf = (out_root != "" ? out_root "/default.conf" : "/etc/nginx/conf.d/default.conf")
  print "map $http_cf_connecting_ip $klong_real_ip_1 {" > conf
  print "    \"\"      $http_x_real_ip;" >> conf
  print "    default $http_cf_connecting_ip;" >> conf
  print "}" >> conf
  print "map $klong_real_ip_1 $klong_client_ip {" >> conf
  print "    \"\"      $binary_remote_addr;" >> conf
  print "    default $klong_real_ip_1;" >> conf
  print "}" >> conf
  print "map $request_method $klong_preset_limit_key {" >> conf
  print "    default \"\";" >> conf
  print "    POST    $klong_client_ip;" >> conf
  print "}" >> conf
  print "map $http_x_klong_preset $klong_missing_header {" >> conf
  print "    \"1\"     0;" >> conf
  print "    default 1;" >> conf
  print "}" >> conf
  print "map $http_sec_fetch_site $klong_cross_site {" >> conf
  print "    \"cross-site\" 1;" >> conf
  print "    default      0;" >> conf
  print "}" >> conf
  printf "limit_req_zone $klong_preset_limit_key zone=klong_preset_post:10m rate=%dr/m;\n", rpm >> conf
  print "limit_conn_zone $klong_preset_limit_key zone=klong_preset_conn:10m;\n" >> conf

  print "server {" >> conf
  print "    listen 80;" >> conf
  print "    listen [::]:80;" >> conf
  print "    server_name _;" >> conf
  print "    root /usr/share/nginx/html;" >> conf
  print "    index index.html;" >> conf
  print "    resolver 1.1.1.1 8.8.8.8 valid=300s ipv6=off;" >> conf
  print "" >> conf
  print "    gzip on;" >> conf
  print "    gzip_types text/plain text/css application/json application/javascript image/svg+xml;" >> conf
  print "" >> conf
  print "    error_page 429 = @klong_rate_limited;" >> conf
  print "    location @klong_rate_limited {" >> conf
  print "        default_type application/json;" >> conf
  print "        add_header Cache-Control \"no-store\" always;" >> conf
  print "        return 429 " sq "{\"error\":{\"message\":\"免费体验通道限制单并发与请求频率，请等待当前任务完成后再试；在右上角填入个人密钥即可解锁高并发与多模型并行生成。\"}}" sq ";" >> conf
  print "    }" >> conf
  print "" >> conf
  print "    location = /api/presets {" >> conf
  print "        default_type application/json;" >> conf
  print "        add_header Cache-Control \"no-store, no-cache, must-revalidate\" always;" >> conf
  print "        alias /etc/klong/presets.json;" >> conf
  print "    }" >> conf
  print "" >> conf
  printf "    location = /api/klong-pricing {\n" >> conf
  printf "        proxy_pass %s/api/pricing;\n", global_url >> conf
  printf "        proxy_ssl_server_name on;\n" >> conf
  printf "        proxy_set_header Host %s;\n", extract_host(global_url) >> conf
  printf "        proxy_set_header Accept \"application/json\";\n" >> conf
  printf "        proxy_hide_header Set-Cookie;\n" >> conf
  printf "        proxy_read_timeout 20s;\n" >> conf
  printf "    }\n\n" >> conf

  for (j = 1; j <= count; j++) {
    s_key = nginx_escape(p_key[j])
    printf "    location /api/preset/%d/ {\n", j >> conf
    print  "        default_type application/json;" >> conf
    print  "        if ($klong_missing_header) { return 403 " sq "{\"error\":{\"message\":\"仅允许从当前工作台页面调用内置福利通道\"}}" sq "; }" >> conf
    print  "        if ($klong_cross_site) { return 403 " sq "{\"error\":{\"message\":\"拒绝跨站调用内置福利通道\"}}" sq "; }" >> conf
    print  "        limit_conn klong_preset_conn 1;" >> conf
    print  "        limit_conn_status 429;" >> conf
    print  "        limit_req zone=klong_preset_post burst=2 nodelay;" >> conf
    print  "        limit_req_status 429;" >> conf
    printf "        proxy_pass %s/;\n", p_base[j] >> conf
    print  "        proxy_ssl_server_name on;" >> conf
    print  "        proxy_http_version 1.1;" >> conf
    print  "        proxy_set_header Connection \"\";" >> conf
    printf "        proxy_set_header Host %s;\n", p_host[j] >> conf
    if (index(tolower(p_host[j]), "googleapis.com") > 0) {
      printf "        proxy_set_header x-goog-api-key \"%s\";\n", s_key >> conf
    } else {
      printf "        proxy_set_header Authorization \"Bearer %s\";\n", s_key >> conf
      print  "        proxy_set_header x-goog-api-key \"\";" >> conf
    }
    print  "        proxy_set_header X-Klong-Preset \"\";" >> conf
    print  "        proxy_hide_header Set-Cookie;" >> conf
    print  "        proxy_buffering off;" >> conf
    print  "        proxy_request_buffering off;" >> conf
    print  "        proxy_cache off;" >> conf
    print  "        client_max_body_size 500m;" >> conf
    print  "        proxy_connect_timeout 30s;" >> conf
    print  "        proxy_send_timeout 600s;" >> conf
    print  "        proxy_read_timeout 600s;" >> conf
    print  "    }" >> conf
    print  "" >> conf
  }

  print "    location /assets/ {" >> conf
  print "        expires 30d;" >> conf
  print "        add_header Cache-Control \"public, immutable\" always;" >> conf
  print "        add_header Referrer-Policy \"strict-origin-when-cross-origin\" always;" >> conf
  print "        add_header X-Content-Type-Options \"nosniff\" always;" >> conf
  print "        add_header Permissions-Policy \"camera=(), microphone=(), geolocation=()\" always;" >> conf
  print "    }" >> conf
  print "" >> conf
  print "    location / {" >> conf
  print "        add_header Cache-Control \"no-cache\" always;" >> conf
  print "        add_header Referrer-Policy \"strict-origin-when-cross-origin\" always;" >> conf
  print "        add_header X-Content-Type-Options \"nosniff\" always;" >> conf
  print "        add_header Permissions-Policy \"camera=(), microphone=(), geolocation=()\" always;" >> conf
  print "        try_files $uri $uri/ /index.html;" >> conf
  print "    }" >> conf
  print "}" >> conf
  close(conf)
  printf "[klong-presets] initialized %d server-hosted preset channel(s) (POST limit=%dr/m)\n", count, rpm
}
'
