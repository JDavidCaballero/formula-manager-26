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
| `audio.js` | `FMAudio`: Sonido sintetizado con **WebAudio API**, sin archivos: motor por pulsos de combustión (`audio-worklet.js`, con bucle de respaldo), viento, público, lluvia y efectos de ruido filtrado. Volumen general y de motor en Ajustes. |
| `planner.js` | `FMPlanner`: curva real de lluvia vs. pronóstico imperfecto por `strategyIQ`, Radar Meteorológico y Gráfica de Posiciones dinámica (22 / 24 / 26 autos). |
| `view3d.js` | `FMView3D`: Vista 3D WebGL principal (Three.js r160 local), 24 circuitos extruidos, monoplazas con geometrías fusionadas (`mergeBufferGeos`), **librea bicolor 3D para My Team (`secondaryColor`)**, 26 cajones de salida, explosiones/humo 3D (`triggerExplosion`) y cámaras `orbit`, `p1`, `p2`, `leader`, `focusDriver`. |
| `net2p.js` | `FMNet2P`: Red **WebRTC P2P** navegador a navegador (Mac ↔ Windows vía `vendor/peerjs.min.js` + STUN Google) con códigos `FM-XXXXX-XXXXX`, modos **Escuderías Rivales** y **Muro Cooperativo**. Los mensajes van cifrados con AES-GCM, con claves derivadas del código de sala; máximo dos jugadores. |
| `rules.js` | `FMRules`: reglas puras del Modo Carrera (precios, compras, premios, patrocinio, inspección FIA, fin de temporada, despido, reparto 2J, saneado y conversión de partidas viejas). Todo gasto pasa por aquí. |
| `race.js` | `FMRace`: constantes y reglas puras de la carrera (decisiones de radio, planes de un clic, goma recomendada, saneado y atajos). |
| `caos.js` | `FMCaos`: barra de caos de la escudería (constantes, costos, riesgo FIA, bloqueos, tirada determinista y saneado de estado y de la instantánea del invitado). Sin DOM. |
| `race.css` | Aspecto del muro en carrera: barra, torre, tarjetas, decisión de radio y pausa. |
| `menus.js`, `menus.css` | `FMMenus`: vistas de inicio, carrera rápida, nueva carrera, gestión, informe y consejo. Solo dibuja; los clics salen por `data-m`. |
| `mobile.js`, `mobile.css` | `FMMobile`: celulares y tabletas (≤1024 px de ancho, ≤540 de alto o táctil ≤1400). Pone las clases `mob`, `mob-p`, `mob-l` y `mob-wide` en `<html>`; todo el CSS móvil cuelga de ellas, así que el escritorio no cambia. Paneles de carrera (`data-mpane`), gestos del mapa 2D y límite de resolución. |
| `lobby-core.js`, `lobby-ui.js` | Estado y pantallas de la sala 2J (protocolo PV=6). El anfitrión valida cada acción del invitado. |
| `engine.js` | Motor principal a 60 FPS: Carrera rápida y Modo Carrera, **Modo My Team** (Escudería #12 local + Escudería #13 invitada = hasta 26 monoplazas), sincronización P2P a 15 Hz con extrapolación suave a 60 FPS en el invitado, instalación PWA (`beforeinstallprompt`) y exportador de logs JSON. |
| `manifest.json`, `sw.js`, `icon.svg` | Instalación como **Desktop PWA** standalone en Windows y Mac con caché offline (excluyendo tráfico WebRTC/PeerJS). |
| `Jugar_FM26_Windows.bat`, `Jugar_FM26_Mac.command` | Lanzadores nativos en 1 clic para Windows (Python o servidor HTTP PowerShell integrado + Edge/Chrome `--app`) y macOS. |

---

## Modo Carrera (reglas de diseño)

- **Capas:** Gestión, Bajo la mesa (requiere Gestión) y Extras. Preajustes: Casual, Manager y Mattia Binotto. Los extras también valen en carrera rápida; en carrera solo cambian entre temporadas.
- **Guardado:** `fm26_career_1..3`. Las partidas `fm26_championship_v1` y `fm26_binotto_v1` se convierten una vez (`fm26_migrated_v2`) y no se borran. `fm26_myteam_v1` se sigue usando igual.
- **Desarrollo:** +1.2 por nivel, máximo +9.6, precio `2.6 × 1.33^nivel × f(rendimiento)`, 1 proyecto por GP, entrega tras el GP siguiente (inmediata en pretemporada). El invierno conserva el 50 %.
- **Ritmo / Atacar (`paceMode`):** reemplaza al antiguo mapa de motor (integrando potencia y desgaste PU en Ahorrar/Neutro/Atacar). Atacar calienta la goma gradualmente (+15°C/vuelta), escala ganancia con habilidad del piloto y acumula carga de riesgo de accidente (`attackLoad`) si se abusa. Gomas de lluvia (`I`/`W`) en asfalto seco sufren blistering rápido (+28/+38°C/vta) y la lluvia refrigera proporcionalmente.
- **I+D Especializado de Unidad de Potencia (`puSpec`):** 6 ramas (`ICE`, `TC`, `MGU`, `BAT`, `ECU`, `GBX`, niveles 0..4) con tooltips legibles y rendimiento según perfil del circuito (`circuitPuBonus`: rectas Monza/Spa vs tracción Mónaco/Singapur); la IA especializa o equilibra según presupuesto/ingenieros.
- **Consejo FIA Ciego y Persistente:** extras bloqueados una vez iniciada la carrera; votación secreta a ciegas con escrutinio animado en vivo (`#btn-fia-scrutiny`), reglas activas persistentes entre temporadas y mezcla de nuevas propuestas + mociones de derogación (10 reglas totales).
- **2J rivales:** cuentas separadas y confidenciales (`redactForRival` oculta piezas grises, munición, sospecha y compras del rival; sin popups de compras rivales). Autoguardado del anfitrión (`careerSlot`) + respaldo local del invitado (`fm26_mp_guest_backup`).
- **Protesta Técnica FIA (`protest-<teamId>`):** hasta 2 denuncias por temporada ($0.4M fianza) en pestaña `🕵️ FIA` contra cualquier rival o IA (y la IA denuncia con alta sospecha). Si es culpable (pieza gris o truco sucio): decomiso, +25s en carrera, -12 pts WCC y multa $2.0M (acusador recupera $1.2M). Si está limpio: Reprimenda FIA (1/2); a la 2ª acusación falsa: -$1.8M, -8 pts WCC y bloqueo de protestas.
- **2J cooperativo:** un equipo, un auto por jugador (anfitrión el 1, invitado el 2). Presupuesto, premios, patrocinio y gastos van 50/50; cada uno mejora solo su auto (a 0.55 del precio). Fiabilidad, boxes y radar sirven a los dos y los paga quien compra.
- **Radio:** el anfitrión abre como máximo una decisión por jugador (`state.dec`); dura 12 s reales y la carrera baja a 1x. Sin respuesta: sigue fuera de boxes, o afloja en un incidente. La IA vive los mismos incidentes.
- **Defender:** una vuelta de bloqueo y dos de espera; cuesta ritmo y goma.
- **Barra de caos** (extras Aceite, Trucos y Cañón): la escudería la llena adelantando, defendiendo bien y con buenas paradas, más rápido si va atrás; se gasta en trucos. Bloqueada las 3 primeras vueltas, las 2 últimas y con Safety Car. Cada pareja de autos da barra una sola vez por adelantamiento y nunca entre compañeros. Los resultados usan una semilla guardada (`state.chaos.seed` + contador), así que recargar no los cambia. El cañón avisa 2 s antes (más el ping si el objetivo es el invitado) y la carrera baja a 1x. Constantes en `caos.js`; reglas en `engine.js` (PHASE 4).
- **Final:** tras el podio la carrera sigue hasta que crucen los autos humanos.
- **Distancias:** la física usa las posiciones del inicio del paso (`_p0`), para que correr a 1x y a 8x dé lo mismo.
- **Piezas del motor** (solo con Gestión): 6 por piloto (combustión, turbo, híbrido, batería, electrónica, caja) en `teamsDev[id].pu`. Se gastan según circuito, ritmo y modo de motor (Cuidar/Normal/Máximo); bajan rendimiento y suben el riesgo de avería. Cupo por temporada (2/3/5 unidades en 5/12/24 GP); pasarse cuesta 5 puestos por pieza, y desde 4 se sale último. Se pueden comprar, reparar o cambiar por el repuesto guardado. La IA usa las mismas reglas (`maintainAI`).
- **Retirar:** botón de dos pasos en el muro; el auto entra a boxes y se guarda. Antes de media carrera se pierde el bono de distancia.
- **Clasificación:** 12 s para elegir Segura/Normal/Al límite por auto (`QRISK`, `state.qPick`). La suerte (`_qU1`, `_qU2`) se tira al crear la carrera, así que recargar no la cambia.
- **ERS Auto:** `FMRace.ersAuto` gasta en rectas y recarga en curvas según la habilidad del piloto. Cargar y Atacar son manuales.
- **Despido:** solo en 1 jugador, tras 2 objetivos fallidos.

## Comandos de Verificación y QA

```bash
node --check ~/proyectos/formula-manager/data.js && \
node --check ~/proyectos/formula-manager/audio.js && \
node --check ~/proyectos/formula-manager/planner.js && \
node --check ~/proyectos/formula-manager/view3d.js && \
node --check ~/proyectos/formula-manager/net2p.js && \
node --check ~/proyectos/formula-manager/engine.js && \
node --check ~/proyectos/formula-manager/rules.js && \
node --check ~/proyectos/formula-manager/race.js && \
node --check ~/proyectos/formula-manager/menus.js && \
node --check ~/proyectos/formula-manager/sw.js
```
