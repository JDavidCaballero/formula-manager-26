# Formula Manager 26 (FM26) — Contexto, Arquitectura y Roadmap

Juego completo multiplataforma (**macOS + Windows 10/11**, **HTML5 + CSS3 + JS + Three.js r160 local + PeerJS WebRTC P2P local + PWA Service Worker + WebAudio API**, cero npm ni servidores de pago) ubicado en:
`/Users/juandavidcaballeromejia/proyectos/formula-manager/`

Formas de abrir / compartir:
- **Mac (1 clic):** doble clic en `Jugar_FM26_Mac.command` (o `open index.html`).
- **Windows 10/11 (1 clic):** doble clic en `Jugar_FM26_Windows.bat` (levanta servidor local y abre ventana nativa de escritorio sin barras en Edge/Chrome).
- **App Web Instalable (PWA):** arrastrar carpeta a Netlify Drop / Cloudflare Pages / GitHub Pages y pulsar `📲 Instalar App`. Ver guía en `COMO_COMPARTIR_WINDOWS_MAC.md`.

---

## Arquitectura de Archivos

| Archivo | Responsabilidad |
| :--- | :--- |
| `index.html` | Layout Broadcast 3 columnas + PWA manifest/icon + Wizard de 3 pasos + Modales (Resultados + Gráfica, Tabla WDC/WCC, Bandera Roja, Re-planificador en vivo, Pausa, **Hub de Fábrica e I+D**, **Clasificación Express Q3**, **Consejo Mundial FIA**, **Creador My Team** y **Sala Multijugador Online 2J**). |
| `style.css` | Paleta carbono/grafito Broadcast F1, `--team-accent` dinámico, estilos de Modo Mattia Binotto, My Team bicolor, Lobby 2J P2P y responsive 13–14". |
| `data.js` | **24 Circuitos F1 2026** (25%), **11 Escuderías oficiales / 22 Pilotos**, `DRIVER_TRAITS` (`rainMaster`, `tireWhisperer`, `aggressive`, `jealous`), catálogos del **Modo Mattia Binotto** (`BINOTTO_CALENDARS`, `SPONSOR_POOL`, `GREY_PARTS_CATALOG`, `FIA_RULE_PROPOSALS`) y de **My Team** (`MYTEAM_ENGINES`, `MYTEAM_FREE_AGENTS`). |
| `audio.js` | `FMAudio`: Sintetizador **WebAudio API** cero-MP3 general en todos los modos (`🔊/🔇`). |
| `planner.js` | `FMPlanner`: curva real de lluvia vs. pronóstico imperfecto por `strategyIQ`, Radar Meteorológico y Gráfica de Posiciones dinámica (22 / 24 / 26 autos). |
| `view3d.js` | `FMView3D`: Vista 3D WebGL principal (Three.js r160 local), 24 circuitos extruidos, monoplazas con geometrías fusionadas (`mergeBufferGeos`), **librea bicolor 3D para My Team (`secondaryColor`)**, 26 cajones de salida, explosiones/humo 3D (`triggerExplosion`) y cámaras `orbit`, `p1`, `p2`, `leader`, `focusDriver`. |
| `net2p.js` | `FMNet2P`: Red **WebRTC P2P** navegador a navegador (Mac ↔ Windows vía `vendor/peerjs.min.js` + STUN Google) con códigos `FM-XXXXX-XXXXX`, modos **Escuderías Rivales** y **Muro Cooperativo**. Los mensajes van cifrados con AES-GCM, con claves derivadas del código de sala; máximo dos jugadores. |
| `engine.js` | Motor principal a 60 FPS: Modo Mattia Binotto, Campeonato Mundial, Carrera Única, **Modo My Team** (Escudería #12 local + Escudería #13 invitada = hasta 26 monoplazas), sincronización P2P a 15 Hz con extrapolación suave a 60 FPS en el invitado, instalación PWA (`beforeinstallprompt`) y exportador de logs JSON. |
| `manifest.json`, `sw.js`, `icon.svg` | Instalación como **Desktop PWA** standalone en Windows y Mac con caché offline (excluyendo tráfico WebRTC/PeerJS). |
| `Jugar_FM26_Windows.bat`, `Jugar_FM26_Mac.command` | Lanzadores nativos en 1 clic para Windows (Python o servidor HTTP PowerShell integrado + Edge/Chrome `--app`) y macOS. |

---

## Comandos de Verificación y QA

```bash
node --check ~/proyectos/formula-manager/data.js && \
node --check ~/proyectos/formula-manager/audio.js && \
node --check ~/proyectos/formula-manager/planner.js && \
node --check ~/proyectos/formula-manager/view3d.js && \
node --check ~/proyectos/formula-manager/net2p.js && \
node --check ~/proyectos/formula-manager/engine.js && \
node --check ~/proyectos/formula-manager/sw.js
```
