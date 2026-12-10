import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { projects, projectCategories, sections, ui } from "../data/content";
import { useLang } from "../lib/i18n";
import { GhostHeading, Placeholder, VideoEmbed } from "./ui";
import { asset } from "../lib/asset";
import { destinoAncla, prefersReducedMotion, scroller } from "../lib/anim";
import { PRESUPUESTO, gpuFallo, perfil, redCara } from "../lib/gpu";
import { useTrasIntro } from "../lib/arranque";
import Carga3D from "./Carga3D";

// El visor arrastra consigo el stack 3D. Se carga aparte para que no entre en
// el bundle principal de quien nunca abre un proyecto con modelo.
const ModelViewer = lazy(() => import("../three/ModelViewer"));
const ProductViewer = lazy(() => import("../three/ProductViewer"));

// Lo que dura el plegado de una ficha (la transicion de `.proj__panel`).
const PLEGADO_MS = 900;
// Cualquier gesto del visitante suelta la correccion de posicion.
const GESTOS = ["wheel", "touchstart", "pointerdown", "keydown"];

/**
 * El hueco de un visor mientras llega su codigo: mismo tamano que el visor
 * que va a entrar (celda o producto) y el mismo aviso que el visor pone
 * despues (Carga3D), asi que al llegar el chunk no cambia nada de sitio.
 */
function Espera3D({ tr, producto = false }) {
  return producto ? (
    <div className="producto escena__espera" aria-busy="true">
      <div className="producto__hueco" />
      <Carga3D texto={tr(ui.loading3d)} />
    </div>
  ) : (
    <div className="modelo escena__espera" aria-busy="true">
      <div className="modelo__hueco" />
      <Carga3D texto={tr(ui.loading3d)} />
    </div>
  );
}

/**
 * Un proyecto con modelo Y video los junta en un solo marco con pestanas
 * —montaje 3D o simulacion en video— y lo pone al lado de la descripcion (ver
 * `proj__cabeza--escena`). Uno debajo de otro eran dos bloques enormes y la
 * mitad derecha del texto se quedaba vacia.
 *
 * Solo se monta la pestana activa: pasar al video suelta el 3D.
 */
function Escena({ p, name }) {
  const { tr } = useLang();
  const medios = [
    p.model ? { id: "modelo", label: ui.tabModel } : null,
    p.video ? { id: "video", label: ui.tabVideo } : null,
  ].filter(Boolean);
  const [activo, setActivo] = useState(medios[0].id);

  return (
    <div className="escena">
      <div className="escena__medios">
        {medios.length > 1 ? (
          <div className="escena__tabs" role="group" aria-label={tr(ui.tabsLabel)}>
            {medios.map((m) => (
              <button key={m.id} type="button" className="escena__tab" aria-pressed={activo === m.id}
                onClick={() => setActivo(m.id)}>
                {tr(m.label)}
              </button>
            ))}
          </div>
        ) : null}

        {activo === "modelo" ? (
          // Mientras llega el visor (el .glb pesa megabytes y con red movil
          // tarda), su hueco ya ocupa lo mismo y lo dice: con `null` la ficha
          // se abria con un vacio negro de varios segundos y sin explicacion.
          <Suspense fallback={<Espera3D tr={tr} />}>
            <ModelViewer model={p.model} label={`${name} · ${tr(ui.model3d)}`} hint={tr(ui.modelDrag)} />
          </Suspense>
        ) : (
          <VideoEmbed id={p.video} poster={p.videoPoster} title={name}
            label={tr(ui.playVideo)} note={tr(ui.videoNote)} />
        )}
      </div>
    </div>
  );
}

export default function Projects() {
  const { tr } = useLang();
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(0);
  const seccion = useRef(null);

  /**
   * Abrir una fila sin que la pagina salte.
   *
   * Abrir una cierra la que estaba abierta, y si esa quedaba ENCIMA (el dron,
   * que arranca abierto) todo lo de debajo sube lo que medía su ficha: en el
   * movil, al tocar la celda la pagina se iba hasta Formacion y habia que
   * volver a buscarla (video del 25-09-2026). Durante los 0,7 s del plegado
   * se compensa en cada fotograma lo que se ha movido el boton tocado, asi
   * que se queda bajo el dedo.
   */
  const anclar = useRef({ boton: null, antes: 0, hasta: 0, obs: null, tope: 0, abre: -1, cortarEncuadre: null });
  /**
   * La correccion NO compite con el dedo: en cuanto el visitante hace algo
   * (tocar, rueda, teclado) se suelta el ancla y manda el. Antes seguia
   * reescribiendo el scroll durante 0,9 s aunque ya estuviera desplazandose,
   * y el gesto se sentia frenado o daba un tiron hacia atras.
   */
  const soltarAncla = () => {
    const a = anclar.current;
    a.boton = null;
    a.obs?.disconnect();
    a.obs = null;
    clearTimeout(a.tope);
    for (const ev of GESTOS) window.removeEventListener(ev, soltarAncla, true);
  };
  const corregir = () => {
    const a = anclar.current;
    if (!a.boton) return;
    const delta = a.boton.getBoundingClientRect().top - a.antes;
    if (Math.abs(delta) <= 0.5) return;
    // La altura REAL de la ventana, no `lenis.scroll`: con el dedo el scroll
    // es nativo y Lenis no se entera (ahi vale lo que tuviera la ultima vez).
    const destino = window.scrollY + delta;
    const lenis = scroller.current;
    if (lenis) lenis.scrollTo(destino, { immediate: true, force: true });
    else window.scrollTo(0, destino);
  };
  /**
   * Y al terminar de abrir, que el visor se VEA.
   *
   * Sujetar el boton bajo el dedo no basta: el visor abre DEBAJO del boton y
   * en una pantalla baja se quedaba casi entero fuera. Medido en 1536x639 con
   * la celda: boton en y=352 y el visor en 509..968, o sea 130 px de celda a
   * la vista (Jorge, 26-09-2026: "salta a una posicion donde no se ve la
   * celda"). Si no esta entero, la pagina se desliza hasta encuadrarlo igual
   * que un enlace del menu (`destinoAncla`: centrado bajo la barra si cabe,
   * pegado a ella si no). Solo al abrir, y solo si nadie ha tocado nada
   * durante el plegado: con un gesto de por medio manda el visitante.
   */
  const encuadrar = (idx) => {
    if (idx < 0) return;
    const panel = seccion.current?.querySelector(`#proj-panel-${idx}`);
    const visor = panel?.querySelector(".modelo, .producto");
    if (!visor) return;
    const r = visor.getBoundingClientRect();
    // Solo si el visor es lo primero de la ficha (escritorio, a dos
    // columnas). En pantalla estrecha va DESPUES de la descripcion: saltar
    // hasta el se comeria el texto, que es lo que se lee primero.
    if (r.top - panel.getBoundingClientRect().top > window.innerHeight * 0.3) return;
    const bar = document.querySelector(".nav");
    const techo = bar ? bar.getBoundingClientRect().bottom : 0;
    if (!r.height || (r.top >= techo - 1 && r.bottom <= window.innerHeight + 1)) return;
    // La cabecera de la ficha justo bajo la barra: el titulo se lee y el
    // visor queda debajo. Encuadrando solo el visor (con `destinoAncla`), en
    // 639 px de alto el titulo acababa debajo de la barra, pisando la marca y
    // la capsula de musica. Si todo cabe de sobra, el conjunto se centra.
    const cabecera = seccion.current.querySelector(`#proj-btn-${idx}`) ?? visor;
    const arriba = cabecera.getBoundingClientRect().top;
    const alto = r.bottom - arriba;
    const libre = window.innerHeight - techo;
    const margen = 12;
    const hueco = alto + margen * 2 <= libre ? (libre - alto) / 2 : margen;
    const destino = alto > 0 ? Math.max(0, window.scrollY + arriba - techo - hueco) : destinoAncla(visor);
    const lenis = scroller.current;
    const inmediato = prefersReducedMotion();
    // Un gesto durante el deslizamiento lo corta en seco, sin pelear con el.
    const a = anclar.current;
    const cortar = () => {
      if (a.cortarEncuadre !== cortar) return;
      a.cortarEncuadre = null;
      for (const ev of GESTOS) window.removeEventListener(ev, cortar, true);
      if (lenis) lenis.scrollTo(window.scrollY, { immediate: true, force: true });
    };
    // Tambien lo corta otro clic en una ficha (ver `alternar`): con la pagina
    // congelada montando la celda, el temporizador de este encuadre y el clic
    // de cerrarla quedaban en cola, el encuadre salia primero y la pagina se
    // deslizaba en pleno cierre (medido: hasta 430 px con el equipo cargado).
    a.cortarEncuadre = cortar;
    for (const ev of GESTOS) window.addEventListener(ev, cortar, { capture: true, passive: true, once: true });
    const fin = () => {
      if (a.cortarEncuadre === cortar) a.cortarEncuadre = null;
      for (const ev of GESTOS) window.removeEventListener(ev, cortar, true);
    };
    if (lenis) lenis.scrollTo(destino, { duration: inmediato ? 0 : 0.9, immediate: inmediato, force: true, onComplete: fin });
    else { window.scrollTo({ top: destino, behavior: inmediato ? "auto" : "smooth" }); setTimeout(fin, 1000); }
  };
  const alternar = (i, boton) => {
    const a = anclar.current;
    a.cortarEncuadre?.();
    a.obs?.disconnect();
    clearTimeout(a.tope);
    // Se abre (y se encuadrara al acabar) o se cierra la que ya estaba abierta.
    a.abre = open === i ? -1 : i;
    a.boton = boton;
    a.antes = boton.getBoundingClientRect().top;
    a.hasta = performance.now() + PLEGADO_MS;
    setOpen((actual) => (actual === i ? -1 : i));
  };
  // Lo que cambia de golpe (el visor 3D de la fila que se cierra se desmonta
  // al instante) se corrige antes de pintar. El plegado animado, con un
  // `ResizeObserver` sobre las fichas: avisa DESPUES de maquetar y ANTES de
  // pintar, solo en los fotogramas en que de verdad cambia algo de alto, asi
  // que la correccion no depende del orden de los `requestAnimationFrame`
  // (con un bucle propio, segun quien corriera antes, el boton se pintaba un
  // fotograma corrido y se veia temblar) ni escribe el scroll sin motivo.
  // Termina con el plegado o en cuanto el visitante toma el mando. Los
  // oyentes se ponen DESPUES del clic que abrio la fila, para no soltarse con
  // su propio evento.
  useLayoutEffect(() => {
    const a = anclar.current;
    if (!a.boton) return undefined;
    corregir();
    for (const ev of GESTOS) window.addEventListener(ev, soltarAncla, { capture: true, passive: true });
    if (typeof ResizeObserver === "function") {
      a.obs = new ResizeObserver(corregir);
      seccion.current?.querySelectorAll(".proj__panel").forEach((el) => a.obs.observe(el));
    }
    a.tope = setTimeout(() => { corregir(); soltarAncla(); encuadrar(a.abre); }, Math.max(0, a.hasta - performance.now()));
    return soltarAncla;
  }, [open]);

  /**
   * Los modelos 3D se bajan en segundo plano MIENTRAS SE RECORRE LA PAGINA,
   * no cuando abre el proyecto: bajar la celda, decodificarla (Draco, ~6 s en
   * escritorio) y calcular su despiece (~3 s) al abrirla era una espera
   * eterna (Jorge, 26-09-2026: "que vaya descargando mientras el usuario
   * desplaza"). En escritorio arranca poco despues de la intro, en su turno
   * (ver lib/arranque.js), y gana todo el recorrido hasta Proyectos. En el
   * telefono, al acercarse a Areas: ahi el hero y la orbita todavia se estan
   * usando. Si alguien salta directo a Proyectos por el menu, el observador
   * de la propia seccion lo cubre.
   *
   * Con cabeza segun el aparato y contra el presupuesto de lib/gpu.js
   * (`PRESUPUESTO.precargaMaxMB`, 20 MB, y 5 con poca memoria):
   *   - se va sumando el peso de cada modelo y el que no cabe se queda para
   *     cuando abran su ficha. Con poca memoria entra el dron (~4 MB) y la
   *     celda (~15 MB) no.
   *   - el dron, que es la ficha que arranca abierta, va primero; los demas
   *     arrancan cada uno por su lado cuando termina (o falla) el anterior,
   *     sin esperar a un `Promise.all` que se para con el primero que falla.
   *   - ahorro de datos o red 2G/3G, mirada JUSTO antes de cada descarga (se
   *     puede haber salido del wifi entre tanto), o la GPU caida: nada.
   */
  const trasIntro = useTrasIntro(4);
  const precargaLanzada = useRef(false);
  // La cola, una vez lanzada, sigue aunque este efecto se rehaga (cambia
  // `trasIntro`): solo se corta al desmontar la seccion.
  const montada = useRef(true);
  useEffect(() => () => { montada.current = false; }, []);
  useEffect(() => {
    const el = seccion.current;
    if (!el || typeof IntersectionObserver !== "function" || precargaLanzada.current) return undefined;
    const topeMB = perfil.memoriaBaja ? PRESUPUESTO.precargaMaxMB.memoriaBaja
      : perfil.movil ? PRESUPUESTO.precargaMaxMB.movil : PRESUPUESTO.precargaMaxMB.escritorio;
    const cola = [
      ...projects.filter((p) => p.producto3d?.model).map((p) => ({ tipo: "producto", model: p.producto3d.model, mb: p.producto3d.pesoMB ?? Infinity })),
      ...projects.filter((p) => p.model).map((p) => ({ tipo: "celda", model: p.model, mb: p.modelPesoMB ?? Infinity })),
    ];
    const tocan = [];
    let suma = 0;
    for (const m of cola) {
      if (suma + m.mb > topeMB) continue;
      suma += m.mb;
      tocan.push(m);
    }
    if (!tocan.length || perfil.datosCaros || gpuFallo()) return undefined;
    const contenido = perfil.movil || perfil.memoriaBaja;
    // En el telefono, cada modelo espera a que el dedo se pare. Bajarlo y
    // montarlo (parseo, geometria, despiece, subida a la GPU) son varios
    // cientos de ms de hilo principal: en pleno desplazamiento eran los
    // tirones del Stack y de Areas (medido, CPU 4x: 16 fps y un paron de
    // 741 ms, contra 27 fps y 69 ms sin precarga). Parado, mientras se lee,
    // no se nota.
    // Y sin ningun cerrojo puesto: con la pagina anclada (el reparto de las
    // cartas, las galaxias) el scroll tampoco se mueve, pero en pantalla hay
    // una animacion, y ahi se colaba el trabajo (medido: 920 ms de paron en
    // pleno reparto).
    // Tampoco con las cartas del Stack en pantalla: ahi se desliza la fila y
    // un parseo de cientos de ms no se interrumpe. Empieza ya en Areas.
    const cartas = document.querySelector(".posters");
    const anclada = () => {
      if (document.documentElement.classList.contains("lenis-stopped")
        || document.body.classList.contains("is-anchored")) return true;
      const r = cartas?.getBoundingClientRect();
      return Boolean(r && r.bottom > 0 && r.top < window.innerHeight);
    };
    // "Quieto" es tambien el dedo: deslizar la fila del Stack en horizontal
    // no desplaza la pagina, y la precarga se colaba justo mientras se
    // recorrian las cartas (Jorge, 27-09-2026: "las tarjetas de stack estan
    // cargando lento, como por pedazos"). El `scroll` va en captura para oir
    // tambien el de la fila, y cualquier toque reinicia la espera.
    const actividad = ["scroll", "touchstart", "touchmove", "pointerdown"];
    const quieto = (ms = 1200) => new Promise((ok) => {
      let t = setTimeout(fin, ms);
      function fin() {
        if (anclada()) { t = setTimeout(fin, ms); return; }
        actividad.forEach((ev) => document.removeEventListener(ev, mueve, true));
        ok();
      }
      function mueve() { clearTimeout(t); t = setTimeout(fin, ms); }
      actividad.forEach((ev) => document.addEventListener(ev, mueve, { passive: true, capture: true }));
    });
    const bajar = async (m) => {
      if (contenido) await quieto();
      if (!montada.current || gpuFallo() || redCara()) return;
      return m.tipo === "producto"
        ? import("../three/ProductViewer").then(({ preloadProducto }) => preloadProducto(m.model))
        : import("../three/ModelViewer").then(({ preloadModel }) => preloadModel(m.model));
    };
    const precargar = () => {
      if (precargaLanzada.current) return;
      precargaLanzada.current = true;
      obs.disconnect();
      // Uno detras de otro para no repartir la conexion (el dron tardaria lo
      // que tarda la celda), pero un fallo no para a los siguientes.
      tocan.reduce(
        (antes, m) => antes.then(() => bajar(m)).catch((e) => console.warn(`[singularity] precarga 3D (${m.model})`, e)),
        Promise.resolve(),
      );
    };
    const obs = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) precargar();
    }, { rootMargin: contenido ? "0px 0px 100% 0px" : "0px 0px 1500px 0px" });
    // Escritorio: en cuanto le toca, tras la intro.
    if (!contenido && trasIntro) { precargar(); return undefined; }
    const areas = document.getElementById("services");
    if (areas) obs.observe(areas);
    obs.observe(el);
    return () => obs.disconnect();
  }, [trasIntro]);

  const visible = useMemo(
    () => (filter === "all" ? projects : projects.filter((p) => p.category === filter)),
    [filter]
  );

  const categoryLabel = (id) => {
    const found = projectCategories.find((c) => c.id === id);
    return found ? tr(found.label) : id;
  };

  return (
    <section id="projects" className="section" ref={seccion}>
      <div className="shell">
        <div className="projects__head">
          <GhostHeading className="display display--lg">
            {tr(sections.projects.heading)}
          </GhostHeading>
        </div>

        {/* Grupo de botones de dos estados, NO pestañas. El patron `tab`
            exige un `tabpanel` al que apuntar y navegacion con flechas, y
            aqui no hay ni una cosa ni la otra: esto filtra una lista. Con
            `role="tab"` puesto, un lector de pantalla anunciaba pestañas que
            no llevan a ningun sitio. */}
        <div className="filters" role="group" aria-label={tr(ui.categories)}>
          <button
            type="button"
            className="filters__btn"
            aria-pressed={filter === "all"}
            onClick={() => {
              setFilter("all");
              setOpen(0);
            }}
          >
            {tr(ui.allProjects)}
            <sup>{projects.length}</sup>
          </button>

          {projectCategories.map((c) => {
            const count = projects.filter((p) => p.category === c.id).length;
            return (
              <button
                key={c.id}
                type="button"
                className="filters__btn"
                aria-pressed={filter === c.id}
                onClick={() => {
                  setFilter(c.id);
                  setOpen(0);
                }}
              >
                {tr(c.label)}
                <sup>{count}</sup>
              </button>
            );
          })}
        </div>

        <div className="proj">
          {visible.map((p, i) => {
            const isOpen = open === i;
            const name = tr(p.name);
            const clips = p.clips || [];
            const escena = Boolean(p.model && p.video);
            // Una sola imagen que acompana al texto, en vez de ir debajo.
            const lado = !escena && p.mediaLado && p.media.length > 0 ? p.media[0] : null;
            // Un producto en 3D (el dron, su empaque) va al lado del texto.
            const producto = !escena && !lado ? p.producto3d : null;
            return (
              <article className="proj__row" key={p.name.en} data-open={isOpen ? "true" : "false"} style={{ "--i": i }}>
                <button
                  type="button"
                  id={`proj-btn-${i}`}
                  className="proj__btn"
                  aria-expanded={isOpen}
                  aria-controls={`proj-panel-${i}`}
                  onClick={(e) => alternar(i, e.currentTarget)}
                >
                  <span className="proj__num">{String(i + 1).padStart(2, "0")}</span>
                  <span className="proj__id">
                    <span className="proj__client">
                      {categoryLabel(p.category)}
                      {p.year ? ` · ${p.year}` : ""}
                    </span>
                    <span className="proj__name">{name}</span>
                  </span>
                  <span className="acc__sign" aria-hidden="true">
                    +
                  </span>
                </button>

                {/* Cerrada, la ficha sigue en el DOM (el plegado se anima),
                    pero `inert` la saca del tabulador y de los lectores: sus
                    enlaces ya no reciben foco estando ocultos. */}
                <div className="proj__panel" id={`proj-panel-${i}`} role="region" aria-labelledby={`proj-btn-${i}`} aria-hidden={!isOpen} inert={!isOpen}>
                  <div>
                    {/* Con modelo y video, o con una imagen que va al lado,
                        la cabecera se parte en dos: texto y medio. */}
                    <div className={escena || lado || producto ? "proj__cabeza proj__cabeza--escena" : "proj__cabeza"}>
                    <div className="proj__body">
                      {/* Una linea en blanco en el texto separa parrafos. */}
                      {tr(p.desc).split("\n\n").map((parrafo, k) => (
                        <p key={k} className="proj__desc">{parrafo}</p>
                      ))}

                      <div className="proj__tags">
                        {p.tags.map((tag) => (
                          <span key={tag.en || tag}>{tr(tag)}</span>
                        ))}
                      </div>

                      {/* El enlace principal y, detras, los documentos que el
                          proyecto tenga que ensenar (p. ej. un plano por pieza),
                          todos en la misma fila. */}
                      {p.href || p.links?.length ? (
                        <div className="proj__links">
                          {p.href ? (
                            <a className="proj__live" href={asset(p.href)} target="_blank" rel="noreferrer noopener">
                              {tr(p.hrefLabel || (p.href.includes("github.com") ? ui.viewRepo : ui.viewProject))}
                            </a>
                          ) : null}
                          {(p.links || []).map((l) => (
                            <a key={l.href} className="proj__live" href={asset(l.href)} target="_blank" rel="noreferrer noopener">
                              {tr(l.label)}
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    {/* El modelo se monta SOLO con el proyecto desplegado: el
                        .glb pesa megabytes y no se le descarga a quien no lo
                        ha pedido. Al cerrar se desmonta y suelta la memoria. */}
                    {escena && isOpen ? <Escena p={p} name={name} /> : null}
                    {producto && isOpen ? (
                      <Suspense fallback={<Espera3D tr={tr} producto />}>
                        <ProductViewer model={producto.model} despiece={producto.despiece} colores={producto.colores} giro={producto.giro} vaiven={producto.vaiven}
                          label={`${name} · ${tr(ui.model3d)} · ${tr(ui.dragToRotate)}`} />
                      </Suspense>
                    ) : null}
                    {/* Con `href`, la imagen lleva a la demo; con `video`, es
                        un bucle mudo de la demo (solo con la ficha abierta, y
                        quieto si el visitante pide menos movimiento). */}
                    {lado?.href ? (
                      <a className="proj__lado proj__lado--demo" href={asset(lado.href)} target="_blank" rel="noreferrer noopener">
                        {lado.video && isOpen && !prefersReducedMotion() && !(lado.videoMovil && redCara()) ? (
                          <video src={asset(perfil.movil && lado.videoMovil ? lado.videoMovil : lado.video)} poster={asset(lado.src)} autoPlay muted loop playsInline
                            preload={perfil.movil ? "metadata" : "auto"} aria-label={lado.alt ? tr(lado.alt) : name} />
                        ) : (
                          <Placeholder src={lado.src} alt={lado.alt ? tr(lado.alt) : name} />
                        )}
                        <span className="proj__lado-cta">{tr(lado.cta)}<span aria-hidden="true"> ↗</span></span>
                      </a>
                    ) : lado ? (
                      <figure className="proj__lado">
                        <Placeholder src={lado.src} alt={lado.alt ? tr(lado.alt) : name} />
                      </figure>
                    ) : null}
                    </div>

                    {/* El modelo se monta SOLO con el proyecto desplegado: el
                        .glb pesa megabytes y no se le descarga a quien no lo
                        ha pedido. Al cerrar se desmonta y suelta la memoria. */}
                    {!escena && isOpen && (p.model || p.video || clips.length) ? (
                      <div className={`proj__interactive${clips.length > 1 ? " proj__interactive--pares" : ""}`}>
                        {p.model ? (
                          <Suspense fallback={<Espera3D tr={tr} />}>
                            <ModelViewer
                              model={p.model}
                              label={`${name} · ${tr(ui.model3d)}`}
                              hint={tr(ui.modelDrag)}
                            />
                          </Suspense>
                        ) : null}

                        {p.video ? (
                          <VideoEmbed
                            id={p.video}
                            poster={p.videoPoster}
                            title={name}
                            label={tr(ui.playVideo)}
                            note={tr(ui.videoNote)}
                          />
                        ) : null}

                        {clips.map((c) => (
                          <VideoEmbed key={c.src} src={c.src} poster={c.poster} title={tr(c.title)} />
                        ))}
                      </div>
                    ) : null}

                    {p.media.length > 0 && !lado && <div className={`proj__media${p.media.length === 1 ? " proj__media--solo" : ""}`}>
                      {p.media.map((m, j) => (
                        <figure key={j} className={m.fit === "contain" ? "proj__figura--entera" : undefined}>
                          <Placeholder
                            palette={m.palette}
                            seed={i * 3 + j}
                            src={m.src}
                            alt={m.alt ? tr(m.alt) : `${name} ${j + 1}`}
                          />
                        </figure>
                      ))}
                    </div>}
                  </div>
                </div>
              </article>
            );
          })}

          {/* La ultima fila no se abre: avisa de que la lista sigue creciendo.
              Mismo trazo que las fichas para que se lea como parte de ellas. */}
          <div className="proj__row proj__row--pronto">
            <div className="proj__btn">
              {/* "00" invisible guarda el ancho de los numeros: con "··" el texto
                  se corria a la izquierda de la columna de arriba. */}
              <span className="proj__num" aria-hidden="true">00</span>
              <span className="proj__id">
                <span className="proj__client">
                  <span className="proj__pulso" aria-hidden="true" />
                  {tr(ui.projBuilding)}
                </span>
                <span className="proj__name">{tr(ui.projMore)}</span>
                <span className="proj__nota">{tr(ui.projMoreNote)}</span>
              </span>
              <span className="proj__obra" aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
