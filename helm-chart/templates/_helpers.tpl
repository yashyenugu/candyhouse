{{/* Generate basic labels */}}
{{- define "candyhouse.labels" -}}
app.kubernetes.io/name: {{ .name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}} 

{{/* Redis settings for a service. */}}
{{- define "candyhouse.redisEnv" -}}
{{- $redis := .Values.redisConnection -}}
- name: REDIS_USE_SENTINEL
  value: {{ $redis.sentinel | quote }}
- name: REDIS_PASSWORD
  value: {{ $redis.password | default .Values.redis.auth.password | quote }}
{{- if $redis.sentinel }}
{{- $given := $redis.sentinels | default list }}
{{- range $i := until 2 }}
{{- $host := printf "%s-redis-node-%d.%s-redis-headless" $.Release.Name $i $.Release.Name }}
{{- if gt (len $given) $i }}{{- $host = index $given $i }}{{- end }}
- name: REDIS_SENTINEL_{{ add1 $i }}
  value: {{ $host | quote }}
{{- end }}
- name: REDIS_MASTER_NAME
  value: {{ $redis.masterName | quote }}
{{- else }}
- name: REDIS_HOST
  value: {{ required "redisConnection.host is required when redisConnection.sentinel is false" $redis.host | quote }}
- name: REDIS_PORT
  value: {{ $redis.port | quote }}
{{- end }}
{{- end -}}
