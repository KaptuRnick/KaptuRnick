#!/usr/bin/env bash
# Pokazuje, gdzie idzie czas podczas prawdziwego renderu.
# Użycie:   ./probe.sh node video.mjs <twoje argumenty>
# Co sekundę zapisuje: zajętość CPU (całość), ile rdzeni zjada Chromium, a ile ffmpeg,
# node i python, oraz zajętość GPU (AMD: gpu_busy_percent). Na końcu wypisuje średnie.
set -u
[ $# -ge 1 ] || { echo "użycie: $0 <polecenie renderu...>"; exit 1; }
HZ=$(getconf CLK_TCK); NCPU=$(nproc)
GPU=$(ls /sys/class/drm/card*/device/gpu_busy_percent 2>/dev/null | head -1)
LOG=probe-$(date +%Y%m%d-%H%M%S).csv
echo "t,cpu_total_pct,chrome_cores,ffmpeg_cores,node_cores,python_cores,gpu_busy_pct,ram_used_gb" > "$LOG"
ticks() { # suma utime+stime procesów, których linia poleceń pasuje do wzorca
  local re=$1 sum=0 p
  for p in /proc/[0-9]*; do
    if grep -qaE "$re" "$p/cmdline" 2>/dev/null; then
      set -- $(sed 's/.*) //' "$p/stat" 2>/dev/null); sum=$((sum + ${12:-0} + ${13:-0}))
    fi
  done; echo $sum; }
cpu() { awk '/^cpu /{print $2+$3+$4+$7+$8+$9, $2+$3+$4+$5+$6+$7+$8+$9}' /proc/stat; }
"$@" & PID=$!; START=$(date +%s)
read b0 t0 < <(cpu); c0=$(ticks 'chrome|headless_shell'); f0=$(ticks '^ffmpeg'); n0=$(ticks '^node'); y0=$(ticks 'python')
while kill -0 $PID 2>/dev/null; do
  sleep 1
  read b1 t1 < <(cpu); c1=$(ticks 'chrome|headless_shell'); f1=$(ticks '^ffmpeg'); n1=$(ticks '^node'); y1=$(ticks 'python')
  g=$( [ -n "$GPU" ] && cat "$GPU" || echo "" )
  m=$(awk '/^MemTotal/{t=$2}/^MemAvailable/{a=$2}END{printf "%.2f",(t-a)/1048576}' /proc/meminfo)
  awk -v t=$(( $(date +%s)-START )) -v b=$((b1-b0)) -v tt=$((t1-t0)) -v c=$((c1-c0)) -v f=$((f1-f0)) -v n=$((n1-n0)) -v y=$((y1-y0)) -v hz=$HZ -v g="$g" -v m="$m" \
    'BEGIN{ if(tt<=0)tt=1; c=(c<0?0:c); f=(f<0?0:f); n=(n<0?0:n); y=(y<0?0:y); printf "%d,%.0f,%.2f,%.2f,%.2f,%.2f,%s,%s\n", t, 100*b/tt, c/hz, f/hz, n/hz, y/hz, g, m }' >> "$LOG"
  b0=$b1; t0=$t1; c0=$c1; f0=$f1; n0=$n1; y0=$y1
done
wait $PID; RC=$?
echo "== $LOG  (rdzeni logicznych: $NCPU, czas: $(( $(date +%s)-START )) s)"
awk -F, 'NR>1{n++;a+=$2;c+=$3;f+=$4;o+=$5;p+=$6; if($7!=""){g+=$7;gn++} if($8>mx)mx=$8}
  END{ if(!n)exit; printf "średnio: CPU %.0f%% | Chromium %.2f rdz. | ffmpeg %.2f rdz. | node %.2f | python %.2f | GPU %s | RAM szczyt %.1f GB\n",
       a/n,c/n,f/n,o/n,p/n,(gn?sprintf("%.0f%%",g/gn):"brak odczytu"),mx }' "$LOG"
echo "Jak czytać: CPU ~100% i GPU nisko => wąskie gardło to procesor (patrz proporcja Chromium:ffmpeg)."
echo "            GPU blisko 100% => wąskie gardło to grafika. CPU nisko i GPU nisko => czekanie (I/O, potok, za mało workerów)."
exit $RC
