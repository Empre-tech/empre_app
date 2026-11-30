// Los ejemplos de cada casilla según el negocio (2026-11-29): una barbería ve «Corte clásico», una tienda de ropa
// «Camiseta Polo blanca» y un fruver «Aguacate Hass». Primero la subcategoría, luego la categoría y al final uno general.
// Sin imports: corre con `node --test`.

export interface Examples {
  /** Nombre de un producto o servicio típico. */
  item: string;
  /** Lo que se escribe de una vez en «Agregar rápido»: nombre y precio. */
  quick: string;
  /** Varios productos dictados de una vez. */
  many: string;
  /** La descripción corta de un producto. */
  detail: string;
  /** Un precio típico en pesos. */
  price: number;
  /** Una variante del producto («Talla M», «Grande»). */
  variant: string;
  /** Un insumo o algo que se usa en el trabajo. */
  supply: string;
  /** Nombre de un negocio así. */
  business: string;
  /** La frase corta del negocio. */
  tagline: string;
  /** Título de una oferta. */
  offer: string;
  /** Una pregunta típica de un cliente y su respuesta. */
  question: string;
  answer: string;
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const GENERAL: Examples = {
  item: 'Producto estrella',
  quick: 'producto 20 mil',
  many: 'producto uno 20 mil, producto dos 35 mil',
  detail: 'Lo que lo hace especial',
  price: 20000,
  variant: 'Grande',
  supply: 'Bolsas',
  business: 'Donde Mary',
  tagline: 'Atención rápida y buenos precios',
  offer: '2x1 los martes',
  question: '¿Tienen domicilio?',
  answer: 'Sí, en el barrio y alrededores. Escríbenos por aquí.',
};

const BY_CATEGORY: Record<string, Examples> = {
  'comida y restaurantes': { item: 'Bandeja paisa', quick: 'bandeja paisa 22 mil', many: 'bandeja paisa 22 mil, sopa del día 8 mil y limonada 5 mil', detail: 'Con frijoles, arroz, chicharrón y huevo', price: 22000, variant: 'Porción grande', supply: 'Arroz', business: 'Sazón de la Abuela', tagline: 'Almuerzos caseros desde las 11', offer: 'Almuerzo + jugo a 15 mil', question: '¿Hoy hay pescado?', answer: 'Sí, mojarra frita hasta que se acabe.' },
  'panaderia cafe y postres': { item: 'Pan de queso', quick: 'pan de queso 2 mil', many: 'pan de queso 2 mil, tinto 1.500 y torta de chocolate 6 mil', detail: 'Recién salido del horno', price: 2000, variant: 'Paquete de 6', supply: 'Harina de trigo', business: 'Panadería La Espiga', tagline: 'Pan caliente desde las 6 am', offer: 'Tinto + pan a 3 mil', question: '¿A qué hora sale el pan?', answer: 'A las 6 de la mañana y a las 4 de la tarde.' },
  'bares y noche': { item: 'Cerveza Águila', quick: 'cerveza águila 5 mil', many: 'cerveza 5 mil, media de aguardiente 45 mil y michelada 9 mil', detail: 'Bien fría', price: 5000, variant: 'Six pack', supply: 'Hielo', business: 'Estadero El Rincón', tagline: 'Música y buen ambiente de jueves a sábado', offer: 'Cubetazo de 6 a 25 mil', question: '¿Cobran cover?', answer: 'No, la entrada es libre.' },
  'mercado y tienda': { item: 'Arroz Diana 500 g', quick: 'arroz 500 g 3.500', many: 'arroz 3.500, aceite 9 mil y panela 3 mil', detail: 'Bolsa de 500 gramos', price: 3500, variant: 'Paca x 25', supply: 'Bolsas', business: 'Tienda Don Pedro', tagline: 'Todo para la casa, con domicilio', offer: 'Mercado básico a 50 mil', question: '¿Tienen domicilio?', answer: 'Sí, gratis en el barrio por compras de 20 mil.' },
  'moda y accesorios': { item: 'Camiseta Polo blanca', quick: 'camiseta polo 45 mil', many: 'camiseta polo 45 mil, jean clásico 90 mil y gorra 35 mil', detail: 'Algodón, horma regular', price: 45000, variant: 'Talla M', supply: 'Bolsas de regalo', business: 'Moda Karla', tagline: 'Ropa nueva cada semana', offer: '2 camisetas por 80 mil', question: '¿Tienen talla L?', answer: 'Sí, en blanco y negro. Escríbenos y te apartamos una.' },
  belleza: { item: 'Corte clásico', quick: 'corte clásico 20 mil', many: 'corte 20 mil, barba 12 mil y cejas 8 mil', detail: 'Con lavado y peinado', price: 20000, variant: 'Cabello largo', supply: 'Cuchillas', business: 'Estilo y Belleza', tagline: 'Con cita o por orden de llegada', offer: 'Corte + barba a 28 mil', question: '¿Atienden sin cita?', answer: 'Sí, por orden de llegada. Con cita no esperas.' },
  'salud y bienestar': { item: 'Consulta general', quick: 'consulta general 60 mil', many: 'consulta 60 mil, control 40 mil y certificado médico 30 mil', detail: '30 minutos, con fórmula si hace falta', price: 60000, variant: 'Control', supply: 'Guantes', business: 'Centro Médico Vida', tagline: 'Atención con cita de lunes a sábado', offer: 'Valoración gratis en enero', question: '¿Reciben EPS?', answer: 'Solo particular. Te damos factura para tu reembolso.' },
  'hogar y construccion': { item: 'Cemento Argos 50 kg', quick: 'cemento 50 kg 32 mil', many: 'cemento 32 mil, varilla 18 mil y bulto de arena 8 mil', detail: 'Bulto de 50 kilos', price: 32000, variant: 'Por unidad', supply: 'Tornillos', business: 'Ferretería El Maestro', tagline: 'Todo para tu obra, con domicilio', offer: '10 % en pintura este mes', question: '¿Llevan a domicilio?', answer: 'Sí, en Cartagena desde 10 mil según el barrio.' },
  tecnologia: { item: 'Cargador tipo C 20W', quick: 'cargador tipo c 25 mil', many: 'cargador tipo c 25 mil, forro 15 mil y vidrio templado 10 mil', detail: 'Carga rápida, con cable', price: 25000, variant: 'Negro', supply: 'Pegante B-7000', business: 'CeluTec', tagline: 'Accesorios y reparación el mismo día', offer: 'Vidrio templado instalado a 10 mil', question: '¿Cambian pantallas?', answer: 'Sí, el mismo día para la mayoría de modelos.' },
  'papeleria y variedades': { item: 'Cuaderno 100 hojas', quick: 'cuaderno 100 hojas 6 mil', many: 'cuaderno 6 mil, lapicero 1.500 y carpeta 3 mil', detail: 'Cuadriculado, pasta dura', price: 6000, variant: 'Rayado', supply: 'Resma de papel', business: 'Papelería El Estudiante', tagline: 'Útiles, fotocopias e impresiones', offer: 'Kit escolar a 35 mil', question: '¿Imprimen a color?', answer: 'Sí, a 1.000 la hoja.' },
  vehiculos: { item: 'Cambio de aceite', quick: 'cambio de aceite 80 mil', many: 'cambio de aceite 80 mil, lavado 25 mil y alineación 50 mil', detail: 'Incluye filtro y revisión', price: 80000, variant: 'Moto', supply: 'Aceite 20W50', business: 'Taller El Pistón', tagline: 'Mecánica rápida y de confianza', offer: 'Lavado gratis con el cambio de aceite', question: '¿Cuánto se demora el cambio de aceite?', answer: 'Unos 30 minutos.' },
  mascotas: { item: 'Baño y corte canino', quick: 'baño canino 35 mil', many: 'baño 35 mil, corte de uñas 10 mil y desparasitación 20 mil', detail: 'Incluye secado y perfume', price: 35000, variant: 'Perro grande', supply: 'Shampoo para perros', business: 'Patitas Felices', tagline: 'Cuidamos a tu mascota como tú', offer: 'Baño + uñas a 40 mil', question: '¿Recogen la mascota?', answer: 'Sí, con transporte desde 8 mil.' },
  'eventos y fiestas': { item: 'Decoración con globos', quick: 'decoración con globos 150 mil', many: 'decoración 150 mil, torta 80 mil y sonido 200 mil', detail: 'Arco de globos y mesa principal', price: 150000, variant: 'Paquete grande', supply: 'Globos', business: 'Fiestas Mágicas', tagline: 'Tu fiesta lista, sin estrés', offer: 'Decoración + torta a 200 mil', question: '¿Con cuánto tiempo hay que reservar?', answer: 'Con una semana es suficiente.' },
  'educacion y clases': { item: 'Clase de inglés', quick: 'clase de inglés 40 mil', many: 'clase de inglés 40 mil, mes de refuerzo 150 mil y clase de guitarra 45 mil', detail: 'Una hora, presencial o virtual', price: 40000, variant: 'Paquete de 8 clases', supply: 'Fotocopias', business: 'Academia Avanza', tagline: 'Clases a tu ritmo', offer: 'Primera clase gratis', question: '¿Las clases son virtuales?', answer: 'Las dos: presencial o por videollamada.' },
  deporte: { item: 'Mensualidad gimnasio', quick: 'mensualidad 70 mil', many: 'mensualidad 70 mil, día 8 mil y plan trimestral 190 mil', detail: 'Acceso de lunes a sábado', price: 70000, variant: 'Trimestral', supply: 'Desinfectante', business: 'Power Gym', tagline: 'Entrena desde las 5 am', offer: 'Inscripción gratis este mes', question: '¿Tienen entrenador?', answer: 'Sí, incluido en la mensualidad.' },
  'turismo y hospedaje': { item: 'Habitación doble', quick: 'habitación doble 150 mil', many: 'habitación doble 150 mil, sencilla 100 mil y tour islas 180 mil', detail: 'Aire acondicionado y desayuno', price: 150000, variant: 'Temporada alta', supply: 'Toallas', business: 'Hostal Brisa del Mar', tagline: 'A dos cuadras de la playa', offer: '3 noches por el precio de 2', question: '¿Incluye desayuno?', answer: 'Sí, de 7 a 10 de la mañana.' },
  'servicios profesionales': { item: 'Declaración de renta', quick: 'declaración de renta 150 mil', many: 'declaración de renta 150 mil, contabilidad mensual 300 mil y asesoría 80 mil', detail: 'Persona natural, con revisión', price: 150000, variant: 'Empresa', supply: 'Papelería', business: 'Asesorías Contables RP', tagline: 'Tus cuentas al día', offer: 'Asesoría inicial gratis', question: '¿Atienden virtual?', answer: 'Sí, por videollamada o en la oficina.' },
};

const BY_SUBCATEGORY: Record<string, Partial<Examples>> = {
  'comida rapida': { item: 'Hamburguesa sencilla', quick: 'hamburguesa sencilla 15 mil', many: 'hamburguesa 15 mil, perro caliente 10 mil y papas 6 mil', detail: 'Carne de res, queso y papas', price: 15000, variant: 'Doble carne', supply: 'Pan de hamburguesa', business: 'Burger del Parque', offer: 'Hamburguesa + gaseosa a 18 mil' },
  'asaderos y pollo': { item: 'Pollo asado entero', quick: 'pollo asado 32 mil', many: 'pollo entero 32 mil, medio pollo 17 mil y papa salada 4 mil', detail: 'Con papa, arepa y ensalada', price: 32000, variant: 'Medio pollo', supply: 'Carbón' },
  'pescados y mariscos': { item: 'Mojarra frita', quick: 'mojarra frita 28 mil', many: 'mojarra 28 mil, cazuela de mariscos 38 mil y arroz con coco 6 mil', detail: 'Con arroz con coco, patacón y ensalada', price: 28000, supply: 'Limones' },
  'fritos y empanadas': { item: 'Arepa de huevo', quick: 'arepa de huevo 4 mil', many: 'arepa de huevo 4 mil, empanada 2.500 y carimañola 3 mil', detail: 'Con huevo y carne', price: 4000, supply: 'Masa de maíz', business: 'Fritos La Esquina' },
  cafeteria: { item: 'Capuchino', quick: 'capuchino 6 mil', many: 'capuchino 6 mil, tinto 2 mil y croissant 5 mil', detail: 'Con leche espumada', price: 6000, variant: 'Grande', supply: 'Café en grano' },
  heladeria: { item: 'Cono de dos bolas', quick: 'cono dos bolas 7 mil', many: 'cono 7 mil, malteada 12 mil y ensalada de frutas 10 mil', detail: 'Elige dos sabores', price: 7000, variant: 'Tres bolas', supply: 'Conos' },
  'jugos y fruterias': { item: 'Jugo de mango en leche', quick: 'jugo de mango 6 mil', many: 'jugo de mango 6 mil, salpicón 8 mil y ensalada de frutas 10 mil', detail: 'Natural, sin azúcar si lo pides', price: 6000, variant: 'En agua', supply: 'Mango' },
  'reposteria y tortas': { item: 'Torta de chocolate', quick: 'torta de chocolate 60 mil', many: 'torta de chocolate 60 mil, cupcake 5 mil y tres leches 8 mil', detail: 'Para 15 personas, por encargo', price: 60000, variant: 'Para 30 personas', supply: 'Harina' },
  fruver: { item: 'Aguacate Hass', quick: 'aguacate hass 3 mil', many: 'aguacate 3 mil, tomate la libra 2.500 y plátano 1.000', detail: 'Maduro, listo para comer', price: 3000, variant: 'Por libra', business: 'Fruver La Cosecha' },
  'carniceria y polleria': { item: 'Carne molida', quick: 'carne molida libra 14 mil', many: 'carne molida 14 mil, pechuga 12 mil y costilla 16 mil', detail: 'Libra, res de primera', price: 14000, variant: 'Por kilo', supply: 'Bolsas al vacío' },
  licorera: { item: 'Aguardiente Antioqueño', quick: 'aguardiente media 45 mil', many: 'aguardiente media 45 mil, ron botella 70 mil y six pack 22 mil', detail: 'Media botella, sin azúcar', price: 45000, variant: 'Botella', offer: 'Six pack a 20 mil los viernes' },
  ropa: { item: 'Camiseta Polo blanca', many: 'camiseta polo 45 mil, jean clásico 90 mil y vestido de flores 75 mil' },
  calzado: { item: 'New Balance 204L', quick: 'zapatos new balance 204l 350 mil', many: 'zapatos new balance 204L 350 mil, tenis nike air max 420 mil y sandalias 60 mil', detail: 'Originales, con caja', price: 350000, variant: 'Talla 40', business: 'Calzado Paso Firme', tagline: 'Tenis y zapatos originales', offer: '15 % en sandalias', question: '¿Tienen talla 42?', answer: 'Sí, en negro y blanco. Te la apartamos.' },
  'accesorios y bisuteria': { item: 'Reloj Casio dorado', quick: 'reloj casio 120 mil', many: 'reloj casio 120 mil, aretes de plata 35 mil y gorra 40 mil', detail: 'Resistente al agua', price: 120000, variant: 'Plateado' },
  'sastreria y arreglos': { item: 'Ruedo de pantalón', quick: 'ruedo de pantalón 8 mil', many: 'ruedo 8 mil, cambio de cremallera 10 mil y ajuste de cintura 15 mil', detail: 'Listo en un día', price: 8000, variant: 'A mano', supply: 'Hilo' },
  barberia: { detail: 'Con máquina y tijera', business: 'Barbería El Patrón' },
  peluqueria: { item: 'Corte y cepillado', quick: 'corte y cepillado 35 mil', many: 'corte 25 mil, cepillado 20 mil y tinte 80 mil', detail: 'Con lavado e hidratación', price: 35000, supply: 'Tinte' },
  unas: { item: 'Manicure semipermanente', quick: 'semipermanente 35 mil', many: 'manicure 20 mil, pedicure 25 mil y semipermanente 35 mil', detail: 'Dura hasta 3 semanas', price: 35000, variant: 'Con diseño', supply: 'Esmalte', business: 'Nails by Kathe', offer: 'Manos + pies a 45 mil' },
  'cejas y pestanas': { item: 'Diseño de cejas', quick: 'diseño de cejas 15 mil', many: 'cejas 15 mil, pestañas pelo a pelo 70 mil y lifting 60 mil', detail: 'Con henna', price: 15000, supply: 'Henna' },
  drogueria: { item: 'Acetaminofén 500 mg', quick: 'acetaminofén caja 6 mil', many: 'acetaminofén 6 mil, suero oral 4 mil y alcohol 7 mil', detail: 'Caja x 10 tabletas', price: 6000, variant: 'Caja x 100', business: 'Droguería Salud Total', question: '¿Tienen domicilio?', answer: 'Sí, las 24 horas.' },
  odontologia: { item: 'Limpieza dental', quick: 'limpieza dental 80 mil', many: 'limpieza 80 mil, resina 90 mil y blanqueamiento 350 mil', detail: 'Con valoración incluida', price: 80000 },
  optica: { item: 'Examen de la vista', quick: 'examen de la vista 40 mil', many: 'examen 40 mil, montura 120 mil y lentes antirreflejo 180 mil', detail: 'Con fórmula el mismo día', price: 40000 },
  'spa y masajes': { item: 'Masaje relajante', quick: 'masaje relajante 90 mil', many: 'masaje 90 mil, limpieza facial 70 mil y piedras calientes 120 mil', detail: '60 minutos', price: 90000 },
  ferreteria: { item: 'Tornillo drywall x 100', quick: 'tornillos drywall 8 mil', many: 'tornillos 8 mil, cinta aislante 4 mil y brocha 6 mil', detail: 'Caja de 100 unidades', price: 8000 },
  'celulares y accesorios': { item: 'Xiaomi Redmi 13', quick: 'celular redmi 13 650 mil', many: 'redmi 13 650 mil, cargador 25 mil y forro 15 mil', detail: '128 GB, con garantía', price: 650000, variant: '256 GB' },
  'reparacion de celulares': { item: 'Cambio de pantalla', quick: 'cambio de pantalla 120 mil', many: 'pantalla 120 mil, batería 80 mil y pin de carga 40 mil', detail: 'Mismo día, con garantía', price: 120000 },
  'taller de motos': { item: 'Mantenimiento general moto', quick: 'mantenimiento moto 90 mil', many: 'mantenimiento 90 mil, cambio de aceite 35 mil y kit de arrastre 150 mil', price: 90000 },
  lavadero: { item: 'Lavado general carro', quick: 'lavado carro 25 mil', many: 'lavado carro 25 mil, lavado moto 12 mil y polichada 60 mil', detail: 'Por dentro y por fuera', price: 25000, variant: 'Camioneta' },
  'repuestos y accesorios': { item: 'Pastillas de freno', quick: 'pastillas de freno 45 mil', many: 'pastillas 45 mil, filtro de aire 25 mil y bombillo 8 mil', price: 45000 },
  veterinaria: { item: 'Consulta veterinaria', quick: 'consulta 50 mil', many: 'consulta 50 mil, vacuna 40 mil y desparasitación 20 mil', detail: 'Con revisión completa', price: 50000 },
  'tienda de mascotas': { item: 'Concentrado Dog Chow 2 kg', quick: 'dog chow 2 kg 35 mil', many: 'dog chow 35 mil, arena para gato 15 mil y collar 20 mil', detail: 'Adulto, raza mediana', price: 35000, variant: '8 kg' },
  'tienda deportiva': { item: 'Balón Golty', quick: 'balón golty 90 mil', many: 'balón 90 mil, guayos nike 280 mil y camiseta de la selección 120 mil', detail: 'Número 5, cosido', price: 90000, variant: 'Talla L' },
  canchas: { item: 'Cancha sintética 1 hora', quick: 'cancha 1 hora 90 mil', many: 'cancha 90 mil, hora nocturna 110 mil y petos 10 mil', price: 90000, variant: 'Nocturna' },
  bar: { item: 'Michelada', quick: 'michelada 9 mil', many: 'michelada 9 mil, cerveza 5 mil y coctel 18 mil' },
  'tours y excursiones': { item: 'Tour Islas del Rosario', quick: 'tour islas 180 mil', many: 'tour islas 180 mil, chiva rumbera 50 mil y city tour 60 mil', detail: 'Con almuerzo y transporte', price: 180000 },
  'fotografia y video': { item: 'Sesión de fotos', quick: 'sesión de fotos 150 mil', many: 'sesión 150 mil, video de evento 400 mil y álbum 120 mil', detail: '1 hora, 30 fotos editadas', price: 150000 },
  'dj y sonido': { item: 'DJ 4 horas', quick: 'dj 4 horas 400 mil', many: 'dj 400 mil, luces 150 mil y hora extra 80 mil', price: 400000 },
  'impresion y fotocopias': { item: 'Impresión a color', quick: 'impresión a color 1.000', many: 'impresión a color 1.000, fotocopia 200 y anillado 4 mil', price: 1000 },
  'diseno y publicidad': { item: 'Diseño de logo', quick: 'diseño de logo 200 mil', many: 'logo 200 mil, tarjetas 90 mil y pendón 60 mil', price: 200000 },
  abogados: { item: 'Consulta jurídica', quick: 'consulta jurídica 100 mil', many: 'consulta 100 mil, derecho de petición 80 mil y tutela 200 mil', price: 100000 },
};

/** Los ejemplos para un negocio: la subcategoría manda; luego la categoría; si no se conoce, los generales. */
export function examplesFor(categoryName?: string | null, subcategoryNames?: (string | null | undefined)[] | null): Examples {
  const base = (categoryName && BY_CATEGORY[plain(categoryName)]) || GENERAL;
  for (const sub of subcategoryNames ?? []) {
    const extra = sub ? BY_SUBCATEGORY[plain(sub)] : undefined;
    if (extra) return { ...base, ...extra };
  }
  return base;
}
