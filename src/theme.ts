// Identidad de Empre (actualizada 2026-11-22): fondo BLANCO, grises neutros para lo de adentro (pozos, bordes) y el
// ROJO de la marca para lo que se elige o se toca. Ya no hay arena cálida: lo elegido (chips, pestañas, botones) va
// en rojo con letra blanca, y las opciones grandes elegidas en rojo suave con borde rojo. El degradado de arriba de las
// pantallas es rojo claro que se funde con el blanco (ScreenGlow).
// El rojo #F03232 va en formas; para TEXTO rojo o fondo con letra blanca, #D42020 (5,2:1). Verde #0B7F3D para la plata y
// Finance, naranja (con letra negra) para las ofertas. Los errores van en negro con ícono.
export const colors = {
  primary: '#D42020', // botón principal en rojo de Empre (texto blanco, 5,2:1)
  primaryDark: '#B91C1C', // texto rojo y enlaces sobre arena (6,2:1) y crema (6,3:1)
  primaryPressed: '#B01A1A',
  primarySoft: '#FDECEC',
  /** La letra sobre rojo (o sobre cualquier fondo de la marca): siempre blanca. */
  onPrimary: '#FFFFFF',
  brand: '#F03232', // el rojo de Empre en formas: punto, foco y lo que pasa ahora
  /** El rojo de referencia del logo (R255 G29 B37, 2026-11-15): trazos como el aro del botón Empre. 3,9:1 sobre blanco: sirve en bordes y formas, no en texto pequeño. */
  brandRef: '#FF1D25',
  // Su cápsula clara (la pestaña elegida): el rojo de referencia al 10 % sobre blanco.
  brandRefSoft: '#FFE8E9',
  selected: '#2B2622', // lo elegido: texto en tinta...
  selectedSoft: '#F0EFEE', // ...sobre arena (el complemento del rojo)
  // Ofertas: naranja solo en sus piezas (etiqueta, «termina hoy», lo que ahorras)
  accent: '#FF9A1F', // fondo de la etiqueta de oferta (texto en negro encima, 8,7:1)
  accentDark: '#E8860A',
  accentInk: '#8C4E10', // naranja para TEXTO sobre arena (5,1:1)
  accentSoft: '#FEF3E9',
  ink: '#2B2622', // el texto: tinta cálida, no negro puro. El negro es solo texto (~10 %)
  muted: '#57534E', // texto secundario (7,2:1 sobre arena, 5,5:1 sobre arena elegida)
  line: '#E7E5E4', // bordes y separadores, cálidos
  // 2026-11-15: el fondo es 80 % BLANCO y 20 % arena cálida. La arena solo vive arriba, en un degradado que se funde
  // con el blanco (ScreenGlow); no es lo que destaca.
  bg: '#FFFFFF',
  // ARENA suave para lo de adentro (pozos, buscadores, pasos, fichas pequeñas): el tono del fondo de antes. Es parte del
  // 20 % de arena: se nota sin destacar.
  well: '#F5F5F4',
  surface: '#FFFFFF', // CREMA, ~20 %: tarjetas, hojas y barras, un paso más claras que el fondo
  verified: '#0A6E35', // abierto, verificado, hecho (texto): verde (revisión UX 2026-12-02)
  verifiedSoft: '#E8F5EC',
  danger: '#2B2622', // errores: negro con ícono, nunca rojo
  /** Pérdidas (salió más de lo que entró): rojo apagado, que se note sin alarmar (usuario, 2026-12-02). Para cifras grandes. */
  loss: '#C27A76',
  success: '#0A6E35',
  warning: '#2B2622', // se acaba pronto: negro y subrayado, no naranja
  hairline: '#E7E5E4',
  faint: '#57534E', // etiquetas pequeñas y pestañas sin elegir
  placeholder: '#8F8984', // texto de ejemplo en los campos (2026-12-02): más claro que lo escrito, para que no parezca un valor
  // Anclas negras y el rojo que brilla sobre ellas
  night: '#F5F5F4', // las anclas ya no son negras: arena clara
  nightLine: '#E7E5E4',
  nightSoft: '#D6D3D1',
  nightText: '#57534E',
  glow: '#B91C1C', // lo vivo en rojo, como texto (sobre arena 5,1:1)
  glowSoft: 'rgba(212,32,32,0.12)',
  // Arena: el complemento del rojo, en poca cantidad (chips, lo elegido, etiquetas)
  sand: '#F0EFEE',
  sandSoft: '#F5F5F4',
  sandInk: '#57534E', // arena para texto sobre crema
  // Plata y Finance: verde. Lo que entra en verde; gastos y fiado en negro.
  finance: '#0A6E35', // texto y formas sobre arena (5:1)
  financeLight: '#0A6E35', // ya no hay fondos negros: el verde de siempre
  financeSoft: '#E8F5EC',
  // La agenda es de Empre: rojo y negro
  agenda: '#D42020',
  agendaLight: '#F7A8A8',
  agendaSoft: '#FDECEC',
  // La arena cálida de arriba del degradado: suave, para que acompañe y no destaque.
  glowTop: '#FFD9DB',
  // Abajo, el fondo termina en blanco (el usuario lo pidió así, 2026-11-14): arena arriba → blanco abajo (ScreenGlow).
  bgEnd: '#FFFFFF',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 10, md: 14, lg: 20, pill: 999 } as const;

/**
 * Tipografía: Inter en toda la app (títulos y texto), como en el lienzo. SF Pro solo se puede usar en Apple; Inter es
 * su par libre y se ve igual en iPhone, Android y web. Se carga con expo-font en app/_layout.tsx; hasta que carga, RN
 * usa la fuente del sistema.
 */
export const fonts = {
  display: {
    medium: 'Inter_500Medium',
    semibold: 'Inter_600SemiBold',
    bold: 'Inter_600SemiBold',
  },
  ui: {
    regular: 'Inter_400Regular',
    medium: 'Inter_500Medium',
    semibold: 'Inter_600SemiBold',
    bold: 'Inter_600SemiBold',
    extrabold: 'Inter_700Bold',
  },
} as const;

/**
 * La escala de letra (plan «un rol por lugar», 2026-11-17): una sola para Perfil, Mi negocio y lo que se sume. Nombres
 * 17/600, títulos de cuadro 15/600, texto 13/500, etiquetas 12, cifras grandes 28/700. Nada de 11,5, 12,5 ni 800 en
 * números chicos; la fuente de títulos queda para los títulos grandes.
 */
export const typeScale = {
  name: { fontSize: 17, lineHeight: 22, fontFamily: fonts.ui.semibold },
  title: { fontSize: 15, lineHeight: 20, fontFamily: fonts.ui.semibold },
  body: { fontSize: 13, lineHeight: 18, fontFamily: fonts.ui.medium },
  label: { fontSize: 12, lineHeight: 16, fontFamily: fonts.ui.semibold },
  figure: { fontSize: 28, lineHeight: 34, fontFamily: fonts.ui.extrabold, fontVariant: ['tabular-nums'] as ['tabular-nums'] },
  figureSmall: { fontSize: 15, lineHeight: 20, fontFamily: fonts.ui.extrabold, fontVariant: ['tabular-nums'] as ['tabular-nums'] },
} as const;

/** Sombra de las tarjetas sobre fondo blanco (como en la vitrina). */
export const cardShadow = {
  shadowColor: '#2B2622',
  shadowOpacity: 0.06,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 3,
} as const;

/** Sombra suave para tarjetas sobre el fondo gris alabastro. */
export const softShadow = {
  shadowColor: '#2B2622',
  shadowOpacity: 0.05,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 2 },
  elevation: 1,
} as const;

/** Sombra suave de los controles que flotan sobre el mapa. */
export const shadow = {
  shadowColor: '#2B2622',
  shadowOpacity: 0.12,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 4,
} as const;
