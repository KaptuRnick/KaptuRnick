# Sprzęt dla pipeline'u „animacja” (Julek i Julka) – raport

Data: 2026-12-03. Punkt odniesienia: Steam Deck (Zen 2 4C/8T, RDNA2 8 CU, 16 GB LPDDR5).

**Oznaczenia:** **[P]** pomiar (mój w kontenerze albo Twój z Decka), **[Ź]** liczba ze źródła z linkiem, **[S]** szacunek (wyliczenie opisane obok), **[Z]** założenie do sprawdzenia.

> **Uwaga o cenach.** Sklepy (x-kom, morele, ceneo, komputronik) były zablokowane dla mojej sesji. Ceny pochodzą z wyników wyszukiwarki z 2026-12-03, nie z otwartej strony produktu. Przed zakupem sprawdź je w sklepie. W 2026 r. trwa kryzys cen pamięci: DDR5 kosztuje kilka razy więcej niż w 2024 r., a 64 GB RAM to ok. 30% kosztu zestawu.

---

## 0. Rekomendacja końcowa

Kup **desktop na Ryzen 9 9950X z 64 GB DDR5, Radeonem RX 9060 XT 16 GB i dwoma dyskami NVMe Gen4 (2 TB + 4 TB)**, z **Ubuntu 26.04 LTS** (ffmpeg 8.0, Mesa 26, jądro 7.0; alternatywa: Fedora 44) i VS Code instalowanym natywnie (nie z Flatpaka). Łącznie ok. **15 700 zł**.

Twój pipeline najbardziej potrzebuje wielu szybkich rdzeni x86 z szerokim SIMD dla workerów (Chromium + x264) i dla tora Python. 9950X daje ok. **9,8× więcej mocy wielowątkowej niż Deck** i **2,3× szybszy pojedynczy rdzeń** przy cenie ok. 2 100 zł.

Karta AMD, bo działa na tym samym sterowniku Mesa co Deck, na którym headless WebGL już u Ciebie działa. NVIDIA dałaby CUDA dla Whispera, ale Whisper osiąga cel ≤ 1 min także na tym CPU.

Szacunkowo: obraz Story2 zamiast 815 s zajmie ok. **95–120 s**, a cały 3-minutowy odcinek z muksem **ok. 2,5–3,5 min**. Cel ambitny (≤ 1,5 min) wymaga jednej zmiany w kodzie: kodowania końcowego w workerach. Threadripper potrzebny byłby dopiero wtedy, gdyby taki czas miał wyjść bez zmian w kodzie.

---

## 1. Analiza wąskich gardeł

### 1.1 Co pokazują Twoje pomiary z Decka

| Pomiar z Decka [P] | Co z niego wynika |
|---|---|
| Story2: 10 129 klatek w 815 s przy 3 workerach = **12,4 kl./s**, czyli ok. 241 ms na klatkę w każdym workerze | Przy 8 wątkach (ok. 5 „efektywnych rdzeni” z SMT) to ok. **400 ms czasu rdzenia na klatkę** |
| Pilot 1080p, supersampling 2× (4× więcej pikseli dla GPU): 15,2 kl./s, prawie tyle samo co Story2 | Czterokrotnie więcej pracy GPU prawie nie zmienia tempa, więc **GPU nie jest wąskim gardłem**. Koszt jest stały na klatkę: CPU, x264 i zrzut. |
| Tor Python: „sufitem są 4 fizyczne rdzenie” | Wprost ograniczenie CPU wielowątkowego |
| `WORKERS=2` przy braku RAM | Pamięć jest drugim ograniczeniem: na Decku 14 GB dzieli CPU, GPU i system |

### 1.2 Co zmierzyłem na kopii pipeline'u [P]

Odtworzyłem render w kontenerze (Xeon Sapphire Rapids, 4 vCPU, bez GPU). Scena: three.js + 8 „wycinanek” przerysowywanych co klatkę w canvas 2D, zrzut JPEG q90 przez Playwright, rura do `ffmpeg libx264`. Klatki 1080×1920. Skrypty są w `pomiary/`.

| Etap | Koszt na klatkę (1 rdzeń kontenera) | Wniosek |
|---|---|---|
| x264 `medium -crf 14` (worker) | **77 ms CPU** | Największy pojedynczy koszt po stronie ffmpeg |
| x264 `slow -crf 19` (mux) | **87 ms CPU** (tylko +13% wobec worker) | Mux to **drugie pełne kodowanie filmu**, prawie tak drogie jak to w workerach |
| x264 `veryfast -crf 14` | 41 ms (−47%), plik mniejszy (4,6 vs 5,2 MB) | Opcja dla pośredniego zapisu (sekcja 6) |
| x264 `medium -crf 18` | 68 ms (−12%) | |
| x264 bez SIMD (`asm=0`) | 386 ms (4,5× wolniej) | x264 bardzo zależy od SIMD (AVX2/AVX-512): wybieraj szerokie SIMD x86 |
| Dekodowanie JPEG w ffmpeg | 4 ms | pomijalne |
| Zrzut JPEG q90 (Chromium) | +57 ms czasu i CPU | Drugi duży koszt. Tu bez GPU, więc zawyżony. Na GPU szacunkowo 20–40 ms [S] |
| Zrzut PNG zamiast JPEG | +98 ms | Nie używać PNG dla klatek |
| `optimizeForSpeed` w CDP | −9 ms | Mały zysk |
| WebGL na SwiftShader (bez GPU) | ok. 50 ms rysowania + ok. 150 ms kompozycji | Tak wygląda render, gdy headless „po cichu” nie trafi na GPU (sekcja 7) |
| 4 x264 po 1 wątku równolegle vs 1 x264 na 4 wątkach | 46,7 vs 40 kl./s (+17%) | Więcej workerów z mniejszą liczbą wątków skaluje się lepiej niż jeden szeroki ffmpeg |
| Start Chromium (headless-shell) | 40–50 ms (pierwszy 165 ms), nowa strona ok. 50 ms | Przy szybkim CPU zimny start i tak przekracza 100 ms |
| RAM na workera (scena testowa) | Chromium ok. 0,42 GB PSS + ffmpeg 0,41–0,55 GB | Ok. 1 GB na workera dla lekkiej sceny. Twoje sceny są cięższe [Z: 1,5–2,5 GB] |

### 1.3 Gdzie idzie czas: podział na zasoby

| Etap | Ogranicza go | Uzasadnienie |
|---|---|---|
| Render klatek (workery) | **CPU wielowątkowo** (głównie), w drugiej kolejności CPU jednowątkowo | Każdy worker = Chromium (canvas 2D i JS na jednym wątku, zrzut JPEG) + x264. Supersampling 4× nie zmienił tempa, więc GPU ma zapas. |
| Mux (`x264 slow`) | **CPU wielowątkowo**, jeden proces | Pełne ponowne kodowanie 10 tys. klatek. Na Decku szacuję je na 4–6 min dla Story2 [S]: 87 ms × ok. 1,75 (wolniejszy rdzeń) / ok. 4,5 rdzenia. |
| Tor Python | **CPU wielowątkowo** + SIMD (numba) | Sam to zmierzyłeś |
| Miks audio | prawdopodobnie **CPU jednowątkowo** [Z] | numpy/scipy w jednym procesie |
| Whisper | **CPU wielowątkowo** (int8, VNNI) albo GPU NVIDIA | CTranslate2 |
| `still.mjs` | **start Chromium** + CPU jednowątkowo | 40–90 ms rysowania + start przeglądarki |
| Studio | **CPU jednowątkowo** (JS, canvas 2D) + GPU | 9–13 ms na klatkę na Decku |
| Testy `node --test` | CPU jedno- i wielowątkowo | Node uruchamia pliki testów równolegle |
| Dysk | **nie jest wąskim gardłem** | Klatki idą rurą w RAM, nie przez dysk. Zapis wideo to kilka MB/s. |

**Hipoteza „wąskim gardłem są 4 rdzenie” zgadza się z danymi.** Szacunkowo ok. 30–40% czasu CPU na klatkę zjada x264, a 60–70% Chromium (canvas 2D, JS, kompozycja, zrzut). Ten podział trzeba potwierdzić pomiarem na Decku przed zakupem (sekcja 7.1). Na wybór CPU wpływa to w małym stopniu: oba składniki chcą szybkich rdzeni. Ma znaczenie dla decyzji, czy zmieniać preset x264.

---

## 2. Porównanie procesorów (dlaczego 9950X)

Jako miarę wydajności wielowątkowej przyjmuję Cinebench R23 z **jednego źródła (CPU-Monkey)**. Sprawdziłem, że zgadza się z testem x264: OpenBenchmarking x264 1080p daje 9950X3D/9900X = 319/260 = 1,23, a R23 daje 1,28. Dla Strix Halo x264 daje 0,65 wobec 9950X3D, a R23 daje 0,70. Rozbieżność wynosi ok. 5%.

| CPU | R23 1 rdzeń [Ź] | R23 wiele rdzeni [Ź] | × Deck (wiele) | × Deck (1 rdzeń) | Cena PLN [Ź] | Ocena |
|---|---|---|---|---|---|---|
| Steam Deck | 975 | 4 359 | 1,0 | 1,0 | – | punkt odniesienia |
| Ryzen 7 9700X (8C) | 2 206 | 23 127 | 5,3 | 2,3 | 1 199 | za mało rdzeni na 10+ workerów |
| **Ryzen 9 9900X (12C)** | 2 231 | 32 960 | **7,6** | 2,3 | 1 549 | wariant „rozsądny” |
| **Ryzen 9 9950X (16C)** | 2 262 | 42 871 | **9,8** | **2,3** | **2 099** | **najlepszy stosunek do potrzeb** |
| Ryzen 9 9950X3D | 2 262 | 42 246 | 9,7 | 2,3 | 2 699 | +600 zł za 3D V-Cache, który w x264 daje ok. +0–9% (9950X3D2 vs 9950X3D: +8,7% x264 [Ź Tom's HW]). Nie warto. |
| Core Ultra 9 285K | 2 380 | 42 620 | 9,8 | 2,4 | – | tyle co 9950X, ale bez AVX-512 i na podstawce bez przyszłości. Phoronix: Linux ≈ 9950X |
| Core Ultra 7 270K Plus | – | ok. 285K +2% (Phoronix Linux) / +8% (Tom's, CB2024) [Ź] | ok. 10 | ok. 2,4 | 1 399 | uczciwa alternatywa budżetowa. Minusy: rdzenie P/E, brak AVX-512, płyta LGA1851 bez ścieżki rozbudowy |
| Ryzen AI Max+ 395 (Strix Halo) | 2 041 | 29 630 (Notebookcheck: mediana 35 991) | 6,8–8,3 | 2,1 | gotowy GMKtec EVO-X2 128 GB: 14 999 | ten sam Mesa co Deck, mocne iGPU, ale ze względu na ceny RAM drożej i wolniej niż 9950X |
| Threadripper 9970X (32C) | – | ok. 76 170 (LanOC, inne źródło) | ok. 17,5 | ok. 2,2 | 10 299 (+ płyta 2 979 + RAM RDIMM ok. 17 160) | ok. 1,8× 9950X za ok. 2,6× cenę zestawu. Tylko wariant „bez ograniczeń” |
| Apple M5 Max (Mac Studio) | GB6 4 338 / 29 430 [Ź] | – | – | ok. 3,2 (GB6) | Mac Studio od 12 499 | najszybszy pojedynczy rdzeń, ale x264 na ARM słabszy (sekcja 2.1) |

Źródła R23: [Deck](https://www.cpu-monkey.com/en/cpu-valve_steam_deck_amd_custom_apu_0405), [1 rdzeń – lista](https://www.cpu-monkey.com/en/cpu_benchmark-cinebench_r23_single_core), [9950X](https://www.cpu-monkey.com/en/benchmark-amd_ryzen_9_9950x-cinebench_r23_multi_core), [9950X3D](https://www.cpu-monkey.com/en/benchmark-amd_ryzen_9_9950x3d-cinebench_r23_multi_core), [9900X vs 9700X](https://www.cpu-monkey.com/en/compare_cpu-amd_ryzen_9_9900x-vs-amd_ryzen_7_9700x), [285K](https://cpu-monkey.com/en/benchmark-intel_core_ultra_9_285k-cinebench_r23_multi_core), [AI Max+ 395](https://www.cpu-monkey.com/en/cpu-amd_ryzen_ai_max_plus_395), [TR 9970X – LanOC](https://lanoc.org/review/cpus/amd-threadripper-9980x-and-9970x?start=2).

x264: [OpenBenchmarking pts/x264](https://openbenchmarking.org/test/pts/x264). Deck w starszym profilu x264: 36 kl./s ([OB](https://openbenchmarking.org/vs/Processor/AMD%20Custom%20APU%200405,AMD%20Ryzen%205%204500U)). 270K Plus: [Phoronix](https://www.phoronix.com/review/intel-core-ultra-7-270k-plus/15), [Tom's HW](https://www.tomshardware.com/pc-components/cpus/intel-core-ultra-7-270k-plus-review/3). 9950X3D2: [Tom's HW](https://www.tomshardware.com/pc-components/cpus/amd-ryzen-9-9950x3d2-review/3).

### 2.1 Dlaczego nie Mac (choć jest dopuszczalny)

- **Kodowanie H.264 na CPU:** w teście [Puget, kodowanie programowe H.264 UHD](https://www.pugetsystems.com/pugetbench/results/compare/Puget%20Bench%20for%20Premiere%20Pro/23/CPU/Apple%20M4%20Max%20(16%20Cores)/AMD%20Ryzen%209%209950X%2016-Core%20Processor/) M4 Max osiąga 55,5 kl./s, a 9950X 77,3 kl./s (0,72×). To przybliżenie, nie x264. Dla M5 Max szacuję ok. 0,8–0,9× 9950X [S].
- **Pojedynczy rdzeń:** M5 Max jest ok. 28% szybszy (GB6 4 338 vs 3 386 [Ź](https://www.macrumors.com/2026/03/05/m5-max-geekbench-benchmarks/)). Studio i skrypty byłyby szybsze niż na 9950X.
- **Koszt przejścia:** macOS ma BSD-owe `sed`/`date`/`stat` (ryzyko w skryptach `sh`), w bazowej wersji tylko 36 GB pamięci i brak CUDA.
- **Kiedy wybrać:** jeśli ważniejsza jest płynność Studio i praca interaktywna niż czas renderu. **Mac Studio M5 Max (12 499 zł)** to wtedy rozsądna opcja.

### 2.2 Pojedynczy rdzeń (Studio, `still`, Node)

9950X ma 2,3× szybszy rdzeń niż Deck w R23 (2 262 vs 975) i 2,5× w GB6 (3 386 vs 1 348 [Ź](https://browser.geekbench.com/processor-benchmarks), [Deck OLED](https://www.notebookcheck.net/AMD-Steam-Deck-OLED-APU-Processor-Benchmarks-and-Specs.799065.0.html)). Nie znalazłem wyników Speedometer 3 dla Decka ani desktopów x86, dlatego przyjmuję przybliżenie GB6/R23 (ok. 2,3–2,5×).

---

## 3. GPU

| Kwestia | Ustalenia | Wniosek |
|---|---|---|
| Czy GPU ogranicza render? | Nie: supersampling 4× nie zmienił tempa [P Deck] | Wystarczy średnia półka |
| iGPU 9950X | 2 CU RDNA2, czyli słabsze od Decka (8 CU) | **Potrzebna karta graficzna** (Studio, kilkanaście kontekstów WebGL) |
| AMD (Mesa radeonsi/RADV) | ten sam stos co na Decku, gdzie headless WebGL już działa | **najmniejsze ryzyko**; `LEMO_ANGLE` jak dziś |
| NVIDIA (własnościowy sterownik) | Docs Chromium: autowykrywanie GL na Linuksie wymaga X (`DISPLAY`), a bez X Vulkan działa tylko „na niektórych konfiguracjach” [Ź](https://raw.githubusercontent.com/chromium/chromium/main/docs/gpu/using-gpu-hardware-in-headless-chrome.md). Błąd `--use-gl=egl` na NVIDIA zamknięto jako „not planned” [Ź puppeteer #9555](https://github.com/puppeteer/puppeteer/issues/9555). Przepis NVIDIA testowano tylko na kartach serwerowych [Ź](https://github.com/jasonmayes/headless-chrome-nvidia-t4-gpu-support). | działa, ale wymaga strojenia; plus: CUDA dla Whispera |
| VRAM | 12–16 workerów to 12–16 osobnych procesów z teksturami 1080×1920 (+ supersampling) | **16 GB**, nie 8 GB [S] |

**Wybór: Radeon RX 9060 XT 16 GB** (2 179–2 622 zł). Moc GPU kilkanaście razy większa niż w Decku. Ma koder VCN (H.264/HEVC/AV1) do opcjonalnego kodowania sprzętowego.

---

## 4. RAM i dysk

**RAM.** Szacunek [S/Z]:

| Składnik | GB |
|---|---|
| 12 workerów × 1,5–2,5 GB (Chromium + ffmpeg; pomiar lekkiej sceny 1 GB, Twoje są cięższe) | 18–30 |
| Studio w przeglądarce (kilkadziesiąt kart na żywo) | 2–4 |
| VS Code + Claude Code + git | 2–3 |
| Whisper small int8 (batched: 3,6 GB [Ź README faster-whisper](https://github.com/SYSTRAN/faster-whisper)) + Kokoro | 2–5 |
| System, bufory | 3–4 |
| **Razem** | **27–46** |

- **Minimum 32 GB** (do ok. 8 workerów), **zalecane 64 GB** (12–16 workerów i praca obok).
- Na Decku tekstury GPU też zajmują RAM. Na karcie graficznej trafiają do VRAM, więc presja na RAM spada.
- `probe.sh` pokazuje szczytowe zużycie RAM. Zmierz nim, ile RAM bierze jeden worker na Twojej scenie.

**Dysk.** Klatki nie dotykają dysku, więc Gen5 nic nie da.

- **2 TB NVMe Gen4** na system i projekt.
- **4 TB NVMe Gen4** na nagrania, WAV i gotowe filmy. Dziś zajmujesz 700 GB z 1 TB, więc to zapas na kilka lat.

---

## 5. Trzy konfiguracje (ceny z 2026-12-03, z wyników wyszukiwarki)

### A. Rozsądna – ok. 9 700 zł

| Część | Model | Cena | Link |
|---|---|---|---|
| CPU | Ryzen 9 9900X (12C) | 1 549 | [x-kom](https://www.x-kom.pl/p/1268710-procesor-amd-ryzen-9-amd-ryzen-9-9900x.html) |
| Płyta | Gigabyte B850 Aorus Elite WiFi7 | 929 | [x-kom](https://www.x-kom.pl/p/1306494-plyta-glowna-socket-am5-gigabyte-b850-a-elite-wf7.html) |
| RAM | Kingston Fury Beast 2×16 GB 6000 CL30 | 2 199 | [x-kom](https://www.x-kom.pl/p/1239947-pamiec-ram-ddr5-kingston-fury-32gb-2x16gb-6000mt-s-cl30-beast-black-expo.html) |
| GPU | Radeon RX 9060 XT 16 GB (Sapphire Pure) | 2 622 | [MediaMarkt](https://mediamarkt.pl/pl/product/_karta-graficzna-sapphire-pure-rx-9060-xt-gaming-oc-16gb-158395589.html) |
| SSD | SanDisk/WD SN850X 2 TB | 1 389 | [x-kom](https://www.x-kom.pl/p/1073278-dysk-ssd-sandisk-2tb-m2-pcie-gen4-nvme-black-sn850x.html) |
| Chłodzenie | Thermalright Peerless Assassin 120 SE | 199 | [x-kom](https://www.x-kom.pl/p/1331487-chlodzenie-procesora-thermalright-peerless-assassin-120-se-2x120mm.html) |
| Zasilacz | be quiet! Pure Power 12 750 W | 399 | [Komputronik (wariant M, niedostępny)](https://www.komputronik.pl/product/816280/be-quiet-pure-power-12-m-750w.html) |
| Obudowa | be quiet! Pure Base 501 | 400 | [be quiet!](https://www.bequiet.com/en-pl/products/pure-base-501-black) |
| **Razem** | | **ok. 9 686 zł** | |

Render ok. **7,6× szybszy** od Decka [S]. Przy 32 GB realnie ok. 8 workerów.

### B. Optymalna (rekomendowana) – ok. 15 700 zł

| Część | Model | Cena | Link |
|---|---|---|---|
| CPU | **Ryzen 9 9950X (16C)** | 2 099 | [x-kom](https://www.x-kom.pl/p/1268707-procesor-amd-ryzen-9-amd-ryzen-9-9950x.html) |
| Płyta | MSI MAG B850 Tomahawk WiFi | 1 159 | [x-kom](https://www.x-kom.pl/p/1513746-plyta-glowna-socket-am5-msi-mag-b850-tomahawk-wifi.html) |
| RAM | **Kingston Fury Beast 2×32 GB 6000 CL30** | 4 679 | [x-kom](https://www.x-kom.pl/p/1353065-pamiec-ram-ddr5-kingston-fury-64gb-2x32gb-6000-cl30-beast-black.html) |
| GPU | **Radeon RX 9060 XT 16 GB** (Sapphire Pure) | 2 622 (Black Friday na Amazon.pl: 2 179) | [MediaMarkt](https://mediamarkt.pl/pl/product/_karta-graficzna-sapphire-pure-rx-9060-xt-gaming-oc-16gb-158395589.html) |
| SSD system | SN850X 2 TB | 1 389 | [x-kom](https://www.x-kom.pl/p/1073278-dysk-ssd-sandisk-2tb-m2-pcie-gen4-nvme-black-sn850x.html) |
| SSD dane | Lexar NM790 4 TB | 1 949 | [Media Expert](https://www.mediaexpert.pl/komputery-i-tablety/dyski-i-pamieci/dyski-wewnetrzne/dysk-lexar-nm790-4tb-ssd) |
| Chłodzenie | Noctua NH-D15 G2 | 629 | [Komputronik](https://www.komputronik.pl/product/977682/chlodzenie-procesora-noctua-nh-d15-g2.html) |
| Zasilacz | Corsair RM750e (ATX 3.1) | 499 | [x-kom](https://www.x-kom.pl/p/1314117-zasilacz-do-komputera-corsair-rm750e-750w-80-plus-gold-atx-31.html) |
| Obudowa | Fractal Design North | 659 | [neonet](https://www.neonet.pl/p/1099566-obudowa-fractal-design-north-charcoal-black.html) |
| **Razem** | | **ok. 15 684 zł** | |

Podstawka AM5 według doniesień ma przyjąć Zen 6 (premiera desktopowych Ryzenów 10000 przesunięta na 2027 [Ź](https://videocardz.com/newz/amd-zen-6-desktop-ryzen-cpus-reportedly-delayed-until-after-computex-2027)), więc za rok można wymienić sam procesor.

### C. Bez ograniczeń – ok. 40 800 zł

| Część | Model | Cena | Link |
|---|---|---|---|
| CPU | Threadripper 9970X (32C) | 10 299 | [x-kom](https://www.x-kom.pl/p/1352186-procesor-amd-threadripper-amd-ryzen-threadripper-9970x.html) |
| Płyta | Gigabyte TRX50 Aero D | 2 979 | [x-kom](https://www.x-kom.pl/p/1276279-plyta-glowna-gigabyte-trx50-aero-d.html) |
| RAM | 4× Kingston 32 GB DDR5-5600 RDIMM ECC (128 GB, 4 kanały) | ok. 17 160 (4 × 4 290) | [Ceneo](https://www.ceneo.pl/166027642) |
| GPU | Radeon RX 9070 XT 16 GB | 3 599 | [x-kom](https://www.x-kom.pl/p/1330927-xfx-radeon-rx-9070-xt-mercury-oc-rgb-white-16gb-gddr6.html) |
| SSD | SN850X 2 TB + SN850X 4 TB | 1 389 + 2 799 | [x-kom](https://www.x-kom.pl/p/1073279-dysk-ssd-sandisk-4tb-m2-pcie-gen4-nvme-black-sn850x.html) |
| Chłodzenie | Noctua NH-U14S TR5-SP6 | 721 | [MediaMarkt](https://mediamarkt.pl/pl/product/_chlodnice-procesora-noctua-nh-u14s-tr5-sp6-jasny-braz-147178782.html) |
| Zasilacz | be quiet! Straight Power 12 1000 W | 989 (chwilowo niedostępny) | [Komputronik](https://www.komputronik.pl/product/842343/be-quiet-straight-power-12-1000w.html) |
| Obudowa | be quiet! Silent Base 802 | 840 | [be quiet!](https://www.bequiet.com/en-pl/products/silent-base-802-black) |
| **Razem** | | **ok. 40 775 zł** | |

- Render ok. **17× szybszy** od Decka [S], czyli ok. 1,8× szybszy niż wariant B.
- Pojedynczy rdzeń taki sam, więc Studio i skrypty nie przyspieszą względem B.
- **Nie polecam przy obecnych cenach RAM RDIMM.** Rozsądniej poczekać na Zen 6 w AM5.

### Laptop (alternatywa)

| Model | Cena | Ocena |
|---|---|---|
| **MacBook Pro 16" M5 Max** (36 GB, 2 TB) | 19 499 (apple.com/pl według [thinkapple, 03.2026](https://thinkapple.pl/2026/03/06/macbook-pro-m5-pro-i-m5-max-polskie-ceny-i-dostepnosc/)) | Najlepszy laptop do tego pipeline'u. W 16" brak dławienia przy długim obciążeniu (CB2024: 2 437 pkt w 16" vs 2 073 w 14" [Ź](https://notebookcheck.net/apple-s-m5-max-in-the-macbook-pro-16-is-around-15-faster-compared-to-the-macbook-pro-14.1250872.0.html)). Render ok. 0,8× wariantu B [S]. Wymaga przejścia na macOS. |
| HP ZBook Ultra G1a (AI Max+ 395, 128 GB) | 18 588 (niedostępny) [Bechtle](https://www.bechtle.com/pl-en/shop/hp-zb-ultra-14-g1a-raim-plus-p-128gb-2tb-ts--4980348-21--p) | Linux, Mesa jak w Decku. Limit mocy laptopa, ok. 6,8× Deck [S]. |

### Monitor (opcjonalnie)

ASUS ProArt PA279CRV (27" 4K IPS, fabrycznie kalibrowany sRGB, pivot): **1 499 zł** ([x-kom](https://www.x-kom.pl/p/597739-monitor-asus-proart-pa279cv.html); adres strony wskazuje model PA279CV, więc sprawdź oznaczenie). Alternatywa: Dell P2725QE, 1 799 zł ([x-kom](https://www.x-kom.pl/p/1336118-monitor-led-27-26-5--28-4-dell-pro-plus-p2725qe.html)).

W pionie 4K daje 2160×3840, więc podgląd 1080×1920 mieści się w skali 2× piksel w piksel.

### Chłodzenie i hałas

Render trzyma CPU w 100% przez minuty lub godziny.

- 9950X fabrycznie bierze do ok. 200 W (PPT).
- W domu ustaw w BIOS **Eco Mode (105 W TDP / 142 W PPT)**. Spadek wydajności wielowątkowej to według słabych źródeł ok. 7–12% ([Vivid Repairs](https://www.vividrepairs.co.uk/amd-ryzen-9-9950x-review-uk-2026); nie znalazłem testu Phoronix ani Tom's HW). Przy 65 W spadek wynosi już ok. 37% ([Club386](https://club386.com/heres-what-happens-when-you-run-an-amd-ryzen-9-9950x-at-65w)). Phoronix zmierzył fabrycznego 9950X: średnio 137 W, szczyt 201 W ([Ź](https://www.phoronix.com/review/amd-ryzen-9950x-9900x/15)).
- Z NH-D15 G2 w Fractal North zestaw będzie cichy, a desktop nie traci taktowania przy długim obciążeniu (w przeciwieństwie do laptopa i Decka).

---

## 6. Szacowane przyspieszenie każdego etapu (wariant B vs Deck)

| Etap | Deck [P] | 9950X + RX 9060 XT | Rodzaj i podstawa |
|---|---|---|---|
| **Story2, obraz** (10 129 kl., 1080×1920@60) | 815 s | **95–120 s** | [S] 815 / 9,8 (R23 MT) = 83 s przy idealnym skalowaniu; przyjmuję 70–85% sprawności (wspólne GPU, pamięć, SMT) |
| **Story2, mux** (`x264 slow crf19`) | nie podano; szacuję 4–6 min | **35–60 s** | [S] 87 ms/kl. [P] ÷ ok. 1,5 (rdzeń Zen 5 vs rdzeń kontenera) ÷ ok. 14 efektywnych wątków |
| Loudnorm 2× + kontrola szczytów | sekundy | sekundy | tylko audio |
| **Odcinek 3 min @60, razem** | ok. 20 min [S] | **ok. 2,5–3,5 min** | cel ≤ 3 min: na granicy bez zmian w kodzie; z opcją 6.2a: **ok. 2 min** |
| Odcinek 10 min @60, razem | ok. 60+ min [S] | **ok. 8–10 min** | cel ≤ 10 min spełniony |
| Pilot 1080p30 ss2× (10 min filmu) | ok. 20 min | ok. 2,5 min | [S] ÷ 9,8 × sprawność; GPU ma zapas |
| **Tor Python** (11 min @60) | ok. 2 h | **ok. 12–15 min** | [S] sufitem są rdzenie: ÷ 9,8; numba może dodatkowo zyskać na AVX-512 (Phoronix: +56% średnio na 9950X [Ź](https://www.phoronix.com/review/amd-zen5-avx-512-9950x/2)) |
| **Miks audio** (438 nut, pogłos) | ok. 7 min | **ok. 2,5–3 min** | [S/Z] jeśli jednowątkowy: ÷ 2,3–2,5; po zrównolegleniu < 1 min |
| **Whisper small**, 10 min | 3,5 min | **ok. 1–1,5 min** bez zmian; **ok. 25–45 s** z `cpu_threads=16` (+ batched) | [Ź] README: i7-12700K, 8 wątków, int8: 13 min audio w 1:42, batched w 0:51 → 10 min ≈ 78 s / 39 s; 9950X z 16 rdzeniami szybszy [S]. **Cel ≤ 1 min osiągalny bez NVIDIA**, ale wymaga zmiany parametru (6.2d). |
| **still.mjs** | 40–90 ms + start Chromium | rysowanie ok. 20–40 ms; z zimnym startem ok. 150–200 ms | [P] start ok. 50 ms + strona 50 ms + zrzut; **< 100 ms tylko z ciągle uruchomioną przeglądarką** (6.2e) |
| **Studio**, podgląd wideo | 9–13 ms/kl., p90 < 22 ms | ok. 4–6 ms, p90 < 10 ms | [S] ÷ 2,3 (pojedynczy rdzeń) + GPU kilkanaście razy mocniejsze; stabilne 60 kl./s z zapasem |
| `node --test` (150) i budowa Studio | nie podano | ok. 3–5× szybciej | [S] pojedynczy rdzeń × równoległe pliki testów |

### 6.1 Ustawienia po zakupie (bez zmian w kodzie)

| Ustawienie | Wartość | Dlaczego |
|---|---|---|
| `WORKERS` | zacznij od **10**, zmierz 6 / 8 / 10 / 12 / 16 | Na Decku 3 workery zajmują ok. 5 efektywnych rdzeni (ok. 1,7 na workera). 9950X ma ok. 20 efektywnych → optimum ok. 10–12 [S]. |
| `RENDER_SLOTS` | **1** (2, jeśli często renderujesz dwa filmy naraz) | Jeden film z 12 workerami lepiej wykorzystuje CPU niż dwa po 6, bo każdy film kończy się wcześniej |
| `LEMO_ANGLE` | **to, co działa dziś na Decku**; potem porównaj `gl` i `vulkan` | Ten sam stos Mesa. Wybierz wartość, przy której nazwa renderera to „AMD Radeon …”, a liczba kl./s jest wyższa. |
| `-threads` w x264 workerów | pozostaw automatyczne albo ogranicz do 2–4 przy ≥ 10 workerach | [P] wiele procesów po 1 wątku = +17% przepustowości |
| BIOS | EXPO (DDR5-6000), Eco Mode 105 W, jeśli ma być cicho | |
| VS Code | natywny `.rpm`/`.deb` zamiast Flatpaka | W Flatpaku terminal i rozszerzenie Claude Code działają w piaskownicy i nie widzą normalnie `ffmpeg`, `uv` ani Chromium z systemu |

### 6.2 Opcjonalne zmiany w kodzie (decyzja właściciela, nic nie wdrażam)

| Zmiana | Szacowany zysk (wariant B) | Koszt i ryzyko |
|---|---|---|
| **a) Jedno kodowanie zamiast dwóch:** workery kodują od razu `slow -crf 19`, segmenty łączysz bez rekompresji, a `mux.sh` zajmuje się tylko dźwiękiem | usuwa cały mux wideo: **−35–60 s** na Story2 (na Decku −4–6 min); workery wolniejsze o ok. 5% [P: slow crf19 = 87 vs 77 ms] | segmenty muszą zaczynać się klatką kluczową (już muszą, skoro dziś łączysz bez rekompresji) |
| b) Pośredni zapis `veryfast` zamiast `medium` (CRF 14) | x264 w workerach **−47% CPU** [P] → obraz ok. −15% | pośredni plik i tak jest kodowany drugi raz, więc strata jakości jest pomijalna przy CRF 14; sprawdź wzrokowo |
| c) Kodowanie sprzętowe końcowe (VAAPI **HEVC/AV1** na RX 9060 XT; H.264 przez VAAPI na RDNA4 niepotwierdzone, sekcja 7.2) | mux z 35–60 s do ok. 10–20 s [S] | przy tej samej przepływności jakość niższa niż x264 slow; trzeba podnieść bitrate. Dla YouTube (który i tak kompresuje ponownie) zwykle akceptowalne. Potrzebny test VMAF. |
| d) Whisper: `cpu_threads=16` (albo bez zmiany kodu: `OMP_NUM_THREADS=16`) + `BatchedInferencePipeline` | 3,5 min → ok. 40–60 s z samymi wątkami, **25–45 s** z batched | domyślnie faster-whisper używa 4 wątków; batched włącza VAD |
| e) `still.mjs` przez ciągle uruchomioną przeglądarkę (np. w serwerze :4711) | **< 100 ms** od zlecenia do JPEG | jeden długo żyjący proces |
| f) Miks audio równolegle (ścieżki w osobnych procesach) | 7 min → < 1 min [S] | zależy od struktury kodu |
| g) Whisper na GPU | do ok. 5–10 s [S z README: large-v2 int8 batched 16 s na 3070 Ti] | NVIDIA (CUDA): pewne. AMD: CTranslate2 ≥ 4.7 ma ROCm i jest kompilowane dla gfx1200 (RX 9060 XT), ale dokumentacja wymienia tylko RDNA2/3, a koła nie ma na PyPI → eksperyment. Cel ≤ 1 min osiągasz bez GPU. |

---

## 7. Ryzyka zgodności i plan weryfikacji

### 7.1 Profilowanie na Decku – zrób przed zakupem (ok. 30 min)

1. **`probe.sh`** podczas renderu Story2: `./animacja-sprzet/probe.sh node core/render/video.mjs …`. Pokazuje rdzenie zajęte przez Chromium i ffmpeg, zajętość GPU (`gpu_busy_percent`) i szczyt RAM.
   - Jeśli CPU ≈ 100% przy niskim GPU, ograniczeniem jest procesor i rekomendacja się potwierdza.
2. **Nazwa renderera WebGL w headless** (wklej w `video.mjs` po załadowaniu sceny):
   ```js
   console.log(await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl');
     return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); }));
   ```
   Musi wypisać „AMD Custom GPU 0405 / radeonsi …”. Jeśli wypisze „SwiftShader” albo „llvmpipe”, najpierw napraw flagi: to jest ok. 6× [Twój pomiar], a u mnie ok. 200 ms na klatkę.
3. **Czasy etapów w `video.mjs`:** `performance.now()` wokół:
   - rysowania canvas 2D,
   - `renderer.render()` + `gl.finish()`,
   - `screenshot`,
   - czekania na `ffmpeg.stdin` (zdarzenie `drain`).

   Wypisz średnie na workera. Długie czekanie na `drain` oznacza, że x264 nie nadąża.
4. **Skalowanie:** `--workers 1 / 2 / 3 / 4`. Jeśli kl./s nie rośnie powyżej 2–3 workerów, sufitem jest CPU.
5. Opcjonalnie: `ffmpeg -benchmark` (czas CPU kodera), `perf top -p <pid>`, oraz `browser.startTracing()` w Playwright na 50 klatek. Ślad otwierasz w `chrome://tracing` albo w Perfetto.

### 7.2 Ryzyka

| Obszar | Stan (2026-12-03) | Ryzyko | Co zrobić |
|---|---|---|---|
| **ffmpeg ≥ 7** | Ubuntu 24.04: 6.1 (za stary). **Ubuntu 26.04: 8.0.1** (universe). Fedora 43: 7.1.5. Fedora 44: 8.1.x. Statyczne buildy BtbN (wariant gpl zawiera libx264): n8.1, n9.1, bez 7.x. [Ź [Ubuntu](https://packages.ubuntu.com/resolute/ffmpeg), [Fedora](https://packages.fedoraproject.org/pkgs/ffmpeg/ffmpeg-free/index.html), [BtbN](https://raw.githubusercontent.com/BtbN/FFmpeg-Builds/master/README.md)] | niskie | Ubuntu 26.04 albo Fedora 44 z repo; sprawdź `ffmpeg -encoders \| grep libx264` (w Fedorze potrzebny pełny ffmpeg z RPM Fusion; `ffmpeg-free` nie ma x264) |
| **Sterownik RX 9060 XT (RDNA4)** | Mesa ≥ 25.0 i jądro ≥ 6.12–6.14 (źródła się różnią). Ubuntu 26.04: jądro 7.0, Mesa 26.0. Fedora 44: jądro 7.0.x, Mesa 26. [Ź [Ubuntu 26.04](https://documentation.ubuntu.com/release-notes/26.04/summary-for-lts-users/)] | niskie | **Uwaga:** jądro 7.0.12 / Ubuntu 7.0.0-28.28 ma regresję amdgpu (głównie obliczenia, do 42× wolniej), poprawioną w 7.0.13 [Ź [Ubuntu Discourse](https://discourse.ubuntu.com/t/amdgpu-performance-regression-in-kernel-7-0-0-28-28/85237)]. Mesa 25.1.2 miała crash na RDNA4 (poprawione w 25.1.3). Używaj aktualnych wersji. |
| **WebGL w headless Chrome (AMD)** | Docs Chromium: `--enable-gpu`; bez X działa `--use-angle=vulkan` „na niektórych konfiguracjach” [Ź [Chromium](https://raw.githubusercontent.com/chromium/chromium/main/docs/gpu/using-gpu-hardware-in-headless-chrome.md)]. Remotion: `angle-egl` = `--use-gl=angle --use-angle=gl-egl`, `vulkan` = `--use-angle=vulkan --use-vulkan=native …` [Ź [open-browser.ts](https://raw.githubusercontent.com/remotion-dev/remotion/main/packages/renderer/src/open-browser.ts)]. Nie znalazłem zgłoszeń problemów specyficznych dla radeonsi/RADV. | **średnie, ale już przetestowane na Decku** (ten sam stos Mesa) | Przenieś flagi z Decka 1:1 i sprawdź nazwę renderera. Dla pewności testuj z sesją graficzną (zmienna `DISPLAY`/Wayland) i bez niej. |
| **WebGL na NVIDIA (gdybyś wybrał RTX)** | Błąd `--use-gl=egl` na NVIDIA zamknięty jako „not planned” [Ź [#9555](https://github.com/puppeteer/puppeteer/issues/9555)]. Programista Chromium radzi unikać `--use-gl` [Ź [graphics-dev](https://groups.google.com/a/chromium.org/g/graphics-dev/c/0MTELvMrOoE)]. Błędy EGL_BAD_ATTRIBUTE w Chromium 140+ pod Waylandem [Ź [NVIDIA forum](https://forums.developer.nvidia.com/t/egl-bad-attribute-with-chromium-based-browsers/343944)]. | **średnie/wysokie** | główny powód wyboru AMD |
| **Limit kontekstów WebGL** | 16 na **proces renderera** (`max_active_webgl_contexts = 16u`), można zmienić flagą `--max-active-webgl-contexts=N` [Ź [źródło Chromium](https://github.com/chromium/chromium/blob/main/content/renderer/webgraphicscontext3d_provider_impl.cc)]. Każdy worker to osobna przeglądarka, więc ma własne 16. Limitu dla całego GPU nie znalazłem; praktycznym sufitem jest VRAM. | niskie | 16 GB VRAM; przy 12–16 workerach obserwuj `amdgpu_top` |
| **Python 3.12** | Koła cp312 dla Linux x86_64 i macOS arm64 są dla: numba 0.68.1, numpy 2.5.5, scipy 1.18.1, soxr, soundfile, pillow, fonttools, onnxruntime 1.32.0, ctranslate2 4.9.1; czysto pythonowe: kokoro-onnx 0.6.1, faster-whisper 1.2.1 [Ź PyPI JSON, sprawdzone dziś] | niskie | numba wymaga numpy < 2.6; onnxruntime na macOS wymaga macOS 14+; `uv` dociąga własnego Pythona niezależnie od dystrybucji |
| **Whisper szybciej** | `cpu_threads=0` daje efektywnie **4 wątki** (CTranslate2: `min(4, rdzenie)`, chyba że ustawiono `OMP_NUM_THREADS`). `BatchedInferencePipeline` jest dostępne od 1.1.0 [Ź [transcribe.py](https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/faster_whisper/transcribe.py)] | brak | **Bez zmiany kodu:** `OMP_NUM_THREADS=16 python transkrybuj.py …` |
| **CUDA (opcja NVIDIA)** | CTranslate2 4.x: CUDA 12; od 4.6.3 cuDNN opcjonalny; RTX 50 (sm_120) w oficjalnych buildach od **4.9.1** [Ź [CHANGELOG](https://raw.githubusercontent.com/OpenNMT/CTranslate2/master/CHANGELOG.md)] | niskie | ctranslate2 ≥ 4.9.1 |
| **Kodowanie sprzętowe AMD** | VAAPI na RX 9060 XT (Mesa 26.1): HEVC, HEVC10 i AV1 kodowanie potwierdzone [Ź [HandBrake #7906](https://github.com/HandBrake/HandBrake/issues/7906)]. **H.264 na RDNA4 niepotwierdzone** (zgłoszenia braku profilu [Ź [Sunshine #4464](https://github.com/LizardByte/Sunshine/issues/4464)]); Fedora usuwa H.264/HEVC z Mesy (potrzebne `mesa-va-drivers-freeworld`). Brak niezależnych testów VMAF RDNA4 vs NVENC vs x264. | średnie (tylko dla opcji 6.2c) | `vainfo \| grep -i enc` po zakupie; do YouTube użyj HEVC/AV1 |
| **VS Code Flatpak** | piaskownica, terminal widzi środowisko Flatpaka | średnie | natywny pakiet `.deb`/`.rpm` |

**Czego nie udało się zweryfikować:**
- wyników x264 Bosphorus 1080p dla Decka, 9950X, 285K i Threadrippera (strona OpenBenchmarking była zablokowana; skalowanie oparłem na R23, sprawdzonym na 2 parach x264),
- Speedometer 3 dla Decka i desktopów x86,
- dokładnego spadku wydajności 9950X przy 105 W,
- testów VMAF kodera sprzętowego RDNA4,
- cen otwartych bezpośrednio na stronach sklepów (są tylko z wyników wyszukiwarki).

### 7.3 Plan weryfikacji na nowym sprzęcie

1. Nazwa renderera WebGL w headless (jak w 7.1.2). Musi to być „AMD Radeon RX 9060 XT (radeonsi…)”, nie SwiftShader ani llvmpipe.
2. `node core/render/video.mjs <seria> --q "…" --size 1080x1920 --fps 60 --workers N` dla N = 3, 6, 8, 10, 12, 16. Zapisz kl./s i `probe.sh`. Cel: Story2 ≤ 120 s obrazu.
3. `time sh mux.sh …` na Story2. Cel: ≤ 60 s.
4. `time node still.mjs …` na zimno i na ciepło.
5. `time python transkrybuj.py` na tym samym 10-min nagraniu: z domyślnymi wątkami i z `cpu_threads=16`.
6. `time node --test` oraz czas budowy Studio.
7. Tor Python na krótkim fragmencie (np. 1 min @60) × 11.
8. Studio: p50/p90 czasu klatki podglądu (ten sam licznik co na Decku).
9. Render w tle i jednocześnie praca w Studio. Sprawdź, czy podgląd trzyma 60 kl./s. Jeśli nie, zmniejsz `WORKERS` o 2 albo uruchom render z `nice -n 10`.
