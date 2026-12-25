/**
 * Contenido de /changelog: qué cambió en Kodu, entrega por entrega, con
 * capturas de antes y después cuando el cambio se ve.
 *
 * Es un archivo de datos a propósito (no una tabla): cada entrega sale con un
 * pull request, así que la novedad se escribe en el mismo PR que el cambio.
 * Las capturas viven en `public/novedades/<fecha>/` como `<nombre>-antes.webp`
 * y `<nombre>-despues.webp`, del mismo tamaño las dos (el comparador las
 * superpone). La entrega más nueva va primero.
 */

export const CATEGORIAS = {
  estetica: 'Estética',
  galeria: 'Galería',
  accesibilidad: 'Accesibilidad',
  editor: 'Editor',
  rendimiento: 'Rendimiento',
  instituciones: 'Instituciones',
  cuenta: 'Tu cuenta',
} as const;

export type Categoria = keyof typeof CATEGORIAS;

export interface Comparacion {
  /** Ruta pública sin el sufijo: `/novedades/2026-12-15/reglas` → `…-antes.webp` y `…-despues.webp`. */
  base: string;
  ancho: number;
  alto: number;
  /** Qué se ve en la captura, para lectores de pantalla. */
  alt: string;
}

export interface Novedad {
  id: string;
  titulo: string;
  descripcion: string;
  categoria: Categoria;
  comparacion?: Comparacion;
  /** Detalles cortos que no entran en la descripción. */
  detalles?: string[];
}

export interface Entrega {
  id: string;
  /** AAAA-MM-DD */
  fecha: string;
  titulo: string;
  resumen: string;
  pr?: number;
  novedades: Novedad[];
}

const CAPTURA = { ancho: 1280, alto: 800 };

export const entregas: Entrega[] = [
  {
    id: 'medir-solo-docentes',
    fecha: '2026-12-25',
    titulo: 'Las mediciones cuentan sólo a docentes',
    resumen: 'Las cuentas del equipo de Kodu ya no se mezclan con las de los docentes al medir el uso.',
    pr: 81,
    novedades: [
      {
        id: 'cuentas-propias-afuera',
        titulo: 'Sin nuestras propias cuentas',
        descripcion: 'El panel de comportamiento de la administración deja afuera las cuentas del equipo y dice cuántas son.',
        categoria: 'cuenta',
      },
    ],
  },
  {
    id: 'todo-mas-simple',
    fecha: '2026-12-24',
    titulo: 'Todo más simple',
    resumen: 'Menos botones y menos texto en cada pantalla: queda a la vista lo que usás siempre y el resto está en un solo menú.',
    pr: 80,
    novedades: [
      {
        id: 'simple-editor',
        titulo: 'El editor, en una sola barra',
        descripcion:
          'El recurso ocupa casi toda la pantalla. Arriba quedan el título, “Ver como alumno” y “Compartir”; lo que se usa cada tanto está en los tres puntos.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-24/simple-editor',
          ...CAPTURA,
          alt: 'El editor de un recurso: antes tres barras con pestañas, portada, descarga, materia y nivel; ahora una sola barra con el título, Ver como alumno y Compartir.',
        },
        detalles: [
          '“Compartir” junta todo: el link, WhatsApp, el código QR para proyectar, publicar en la galería, descargar sin internet y el código para tu aula virtual.',
          'Tres puntos: empezar otro chat, la portada, el modo rápido y ver el código.',
          'La lista de pruebas de Kodu aparece sólo si algo no anduvo bien.',
          'Salieron las caritas y el indicador de consumo.',
        ],
      },
      {
        id: 'simple-crear',
        titulo: 'Crear es una sola pregunta',
        descripcion:
          'Escribís qué querés y listo. Si todavía no lo tenés claro, desde ahí mismo lo pensás con Kodu en el Taller.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-24/simple-crear',
          ...CAPTURA,
          alt: 'El cuadro para crear un recurso: antes dos tarjetas para elegir un camino; ahora un campo de texto y un botón.',
        },
      },
      {
        id: 'simple-inicio',
        titulo: 'Mis recursos, sin ruido',
        descripcion:
          'Cada recurso tiene un solo menú con ver, copiar y borrar. El buscador aparece cuando tenés más de cuatro.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-24/simple-inicio',
          ...CAPTURA,
          alt: 'Mis recursos: antes cada tarjeta tenía varios íconos y la lista tenía filtros y orden; ahora un solo menú por tarjeta y un buscador.',
        },
      },
      {
        id: 'simple-galeria',
        titulo: 'La galería se filtra en un renglón',
        descripcion:
          'Buscador, materia y nivel, uno al lado del otro. El botón para llevarte un recurso ahora dice “Hacer mi copia”.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-24/simple-galeria',
          ...CAPTURA,
          alt: 'La galería: antes los niveles y las materias ocupaban dos filas de botones; ahora un buscador y dos listas en el mismo renglón.',
        },
      },
      {
        id: 'simple-cuenta',
        titulo: 'Un menú más corto',
        descripcion:
          '“Reglas de la IA” pasó al menú de tu cuenta, con Mi cuenta y Novedades. Mi plan se abre tocando tus créditos, y cambiar la contraseña está plegado hasta que lo necesitás.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-24/simple-cuenta',
          ...CAPTURA,
          alt: 'Mi cuenta: antes el formulario de contraseña siempre abierto y cuatro destinos en el menú; ahora tres destinos y la contraseña plegada.',
        },
      },
    ],
  },
  {
    id: 'sin-vueltas-en-falso',
    fecha: '2026-12-24',
    titulo: 'Sin recursos repetidos ni charlas vacías',
    resumen: 'Un corte de internet ya no te hace crear lo mismo dos veces, y el Taller arranca con lo que ya le contaste.',
    pr: 79,
    novedades: [
      {
        id: 'taller-puertas',
        titulo: 'El Taller empieza con tu tema',
        descripcion:
          'Escribís el tema o la idea en la misma tarjeta y Kodu ya te contesta. Mis ideas muestra sólo las charlas en las que contaste algo.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-24/taller-puertas',
          ...CAPTURA,
          alt: 'El Taller de ideas: antes dos tarjetas con una flecha y dos ideas sin nombre en la lista; ahora cada tarjeta tiene un campo para escribir y la lista está limpia.',
        },
      },
      {
        id: 'corte-de-conexion',
        titulo: 'Si se corta internet, tu recurso sigue',
        descripcion:
          'Kodu sigue trabajando aunque se corte la conexión, y el editor espera el resultado. Sólo te ofrece reintentar si el pedido no terminó.',
        categoria: 'editor',
        detalles: ['Dos pedidos al mismo tiempo sobre un recurso ya no se pisan: Kodu te avisa que todavía está con el primero.'],
      },
      {
        id: 'sin-recursos-en-blanco',
        titulo: 'Crear recurso pide una frase',
        descripcion: 'Ya no abre un editor vacío: contás qué querés y Kodu empieza a armarlo.',
        categoria: 'editor',
      },
    ],
  },
  {
    id: 'primer-recurso',
    fecha: '2026-12-24',
    titulo: 'Del tema al aula, con menos pasos',
    resumen: 'Crear el primer recurso es más directo, la espera se explica y al terminar Kodu te dice cómo seguir.',
    pr: 78,
    novedades: [
      {
        id: 'empezar-con-el-tema',
        titulo: 'Empezá con el tema y el grado',
        descripcion:
          'Si todavía no creaste nada, Mis recursos te pregunta qué vas a dar y lo arma directo. El Taller de ideas sigue ahí si preferís pensarlo antes.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-24/primer-inicio',
          ...CAPTURA,
          alt: 'Mis recursos sin recursos: antes un mensaje con un botón al Taller; ahora un formulario con el tema, el grado y qué armar.',
        },
        detalles: [
          'Ya no se abre un cuadro pidiendo título y descripción antes de empezar: el título sale de tu pedido y lo cambiás cuando quieras.',
          'Los pedidos de ejemplo del editor se crean de un toque.',
        ],
      },
      {
        id: 'espera-explicada',
        titulo: 'Sabés cuánto falta y podés irte',
        descripcion:
          'Mientras se crea un recurso, Kodu dice cuánto suele tardar. Podés cerrar la página: se sigue armando y Mis recursos te muestra cuándo está.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-24/primer-espera',
          ...CAPTURA,
          alt: 'El editor mientras se crea un recurso: ahora el chat dice cuánto suele tardar, que se puede cerrar la página y ofrece avisar por mail.',
        },
        detalles: ['Si el correo está configurado en Kodu, también te puede avisar por mail cuando termina.'],
      },
      {
        id: 'como-seguimos',
        titulo: 'Y ahora, a clase',
        descripcion:
          'Apenas termina un recurso, el chat te ofrece llevarlo a clase con un link o un código QR, y los cambios que más se piden: más fácil, más difícil, con puntaje o arreglar algo que no anda.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-24/primer-listo',
          ...CAPTURA,
          alt: 'El editor con un recurso recién creado: ahora el chat muestra "Tu recurso está listo" con el botón Usarlo en clase y cuatro ajustes para elegir.',
        },
      },
    ],
  },
  {
    id: 'medir-el-uso',
    fecha: '2026-12-24',
    titulo: 'Kodu empieza a medir qué se usa',
    resumen: 'Para mejorar lo que hace falta, ahora sabemos qué partes de Kodu se usan y dónde se traba la gente.',
    pr: 76,
    novedades: [
      {
        id: 'medicion-de-uso',
        titulo: 'Qué medimos y qué no',
        descripcion:
          'Cuando usás Kodu queda registrado qué páginas abrís y qué funciones usás, como copiar el link, mostrar el QR o salir mientras la IA todavía trabaja. Lo ve sólo la administración de Kodu.',
        categoria: 'cuenta',
        detalles: [
          'No se guarda tu IP ni tu navegador, y no se comparte con otras empresas.',
          'De tus alumnos no se registra nada: el link público sigue sumando sólo un número de visitas.',
          'Los registros se borran a los 400 días, o cuando borrás tu cuenta.',
        ],
      },
    ],
  },
  {
    id: 'rediseno-segunda-parte',
    fecha: '2026-12-24',
    titulo: 'La interfaz nueva llega al resto de Kodu',
    resumen: 'Mi plan, Mi cuenta, Precios, Mi organización y el panel de administración se suman al rediseño.',
    pr: 75,
    novedades: [
      {
        id: 'plan-nuevo',
        titulo: 'Mi plan muestra tu saldo en grande',
        descripcion:
          'Los créditos que te quedan son lo primero que se ve. Al lado está el plan Individual, con cuántos recursos nuevos alcanza por mes.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-24/plan',
          ...CAPTURA,
          alt: 'Mi plan: antes tres tarjetas angostas; ahora el saldo en grande sobre azul, la oferta del plan Individual al lado y los movimientos y pagos debajo.',
        },
      },
      {
        id: 'cuenta-nueva',
        titulo: 'Mi cuenta, un ajuste por renglón',
        descripcion:
          'A la izquierda dice qué es cada ajuste y a la derecha están los campos.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-24/cuenta',
          ...CAPTURA,
          alt: 'Mi cuenta: antes cuatro tarjetas; ahora renglones con el nombre del ajuste a la izquierda y los campos a la derecha.',
        },
      },
      {
        id: 'precios-nuevos',
        titulo: 'Precios más fáciles de comparar',
        descripcion:
          'La licencia que le corresponde a tu matrícula se pinta de azul mientras movés el deslizador, y lo que incluyen todas está una sola vez.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-24/precios',
          ...CAPTURA,
          alt: 'Precios: antes cada licencia repetía la misma lista; ahora las tarjetas muestran el precio mensual y el del ciclo, y la que corresponde está en azul.',
        },
      },
      {
        id: 'organizacion-nueva',
        titulo: 'Mi organización, por secciones',
        descripcion:
          'El nombre de la institución y el acceso a Plan y facturación están arriba. Después vienen las invitaciones, el consumo y los docentes.',
        categoria: 'instituciones',
        comparacion: {
          base: '/novedades/2026-12-24/organizacion',
          ...CAPTURA,
          alt: 'Mi organización: ahora el nombre del colegio está en grande sobre azul, con el botón Plan y facturación al lado.',
        },
      },
      {
        id: 'panel-nuevo',
        titulo: 'El panel de administración tiene un solo menú',
        descripcion:
          'Las secciones del panel ocupan el menú del costado, en vez de sumarse como un segundo menú.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-24/panel',
          ...CAPTURA,
          alt: 'Resumen del panel: antes había dos menús uno al lado del otro; ahora hay uno solo, azul oscuro.',
        },
        detalles: [
          'En Docentes, cada persona ocupa un renglón parejo aunque el nombre o el email sean largos.',
          'El gráfico del resumen ya no sale vacío en los equipos que tienen activado "reducir movimiento".',
        ],
      },
      {
        id: 'avisos-nuevos',
        titulo: 'Invitaciones y avisos con dibujo',
        descripcion:
          'Las invitaciones, la confirmación del email y el alta de instituciones explican qué pasó y qué hacer, con un dibujo al lado.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-24/avisos',
          ...CAPTURA,
          alt: 'Contratar Kodu para una institución sin haber ingresado: antes una tarjeta chica; ahora un dibujo de una escuela sobre azul y los botones al lado.',
        },
      },
    ],
  },
  {
    id: 'rediseno',
    fecha: '2026-12-23',
    titulo: 'Kodu tiene una interfaz nueva',
    resumen: 'Cambiamos dónde está cada cosa y cómo se ve: un menú al costado, los recursos en primer plano y más lugar para trabajar.',
    pr: 74,
    novedades: [
      {
        id: 'mis-recursos-nuevo',
        titulo: 'Un menú al costado y tus recursos adelante',
        descripcion:
          'Mis recursos, Taller de ideas, Galería y Reglas de la IA ahora están siempre a mano en el menú del costado, y "Crear recurso" es el único botón amarillo. El último recurso que editaste abre la página, y las portadas ocupan toda la tarjeta.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-23/mis-recursos',
          ...CAPTURA,
          alt: 'Mis recursos: antes el menú estaba arriba y las tarjetas tenían marco; ahora hay un menú azul oscuro al costado y las portadas se ven completas.',
        },
        detalles: [
          'Tus créditos y tu cuenta están al pie del menú. Ahí adentro están Precios, Novedades y el modo oscuro.',
          'Los recursos sin portada tienen una provisoria con un dibujo de su materia.',
        ],
      },
      {
        id: 'editor-nuevo',
        titulo: 'El editor aprovecha toda la pantalla',
        descripcion:
          'El menú se achica a íconos y le deja el lugar a la conversación y a la vista previa. Adjuntar, Modo rápido y Enviar quedaron juntos en el mismo cuadro donde escribís.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-23/editor-rediseno',
          ...CAPTURA,
          alt: 'Editor: antes tenía el menú arriba y el modo rápido sobre la conversación; ahora ocupa todo el alto y el modo rápido está en el cuadro para escribir.',
        },
        detalles: [
          'Abrir, QR y Descargar son íconos; Copiar URL es el botón destacado.',
        ],
      },
      {
        id: 'galeria-nueva',
        titulo: 'Galería con un ejemplo grande',
        descripcion:
          'El buscador, el nivel y las materias están juntos arriba, y el primer ejemplo de Kodu se ve en grande.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-23/galeria-rediseno',
          ...CAPTURA,
          alt: 'Galería: antes tres ejemplos iguales con marco; ahora un ejemplo grande y los otros dos al lado.',
        },
      },
      {
        id: 'taller-nuevo',
        titulo: 'Tus ideas del Taller, en una lista',
        descripcion:
          'Cada idea ocupa un renglón, con su estado y el botón para seguirla.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-23/taller',
          ...CAPTURA,
          alt: 'Taller de ideas: antes las ideas eran tarjetas debajo de un título centrado; ahora son renglones con su estado y el botón Seguir.',
        },
      },
      {
        id: 'celular-nuevo',
        titulo: 'En el celular, el menú está abajo',
        descripcion:
          'Recursos, Taller, Galería y el botón para crear quedan al alcance del pulgar.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-23/celular',
          ...CAPTURA,
          alt: 'Mis recursos en el celular: ahora hay una barra abajo con Recursos, Taller, Galería y el botón amarillo para crear.',
        },
      },
      {
        id: 'portada-nueva',
        titulo: 'Portada nueva',
        descripcion:
          'La página de inicio muestra desde arriba un recurso que se puede probar, sobre el azul de Kodu.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-23/portada',
          ...CAPTURA,
          alt: 'Portada de Kodu: antes blanca y con el título centrado; ahora azul, con el título a la izquierda y el recurso de ejemplo debajo.',
        },
      },
      {
        id: 'ingreso-nuevo',
        titulo: 'Ingresar y crear cuenta',
        descripcion:
          'El formulario comparte la pantalla con recursos reales, para que quien llega por primera vez vea qué se puede hacer.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-23/ingreso',
          ...CAPTURA,
          alt: 'Ingresar: antes una tarjeta en el centro; ahora el formulario a la izquierda y recursos de ejemplo sobre azul a la derecha.',
        },
      },
      {
        id: 'oscuro-nuevo',
        titulo: 'Modo oscuro',
        descripcion:
          'Los grises del modo oscuro ahora tienen un tono violeta y acompañan al menú.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-23/oscuro',
          ...CAPTURA,
          alt: 'Mis recursos en modo oscuro, antes y después.',
        },
      },
    ],
  },
  {
    id: 'borrar-cuenta',
    fecha: '2026-12-15',
    titulo: 'Podés borrar tu cuenta desde Mi cuenta',
    resumen: 'Si ya no vas a usar Kodu, borrás tu cuenta y todo lo que creaste sin tener que escribirle a nadie.',
    pr: 73,
    novedades: [
      {
        id: 'borrar-mi-cuenta',
        titulo: 'Borrar mi cuenta',
        descripcion:
          'Al final de Mi cuenta hay una sección nueva, plegada, que explica qué se borra y pide confirmar con tu contraseña (o con tu email, si entrás con Google). Se borran tus recursos, tus reglas y tus ideas del Taller, se cierra la sesión en todos los dispositivos y el email queda libre por si algún día querés volver.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-15/borrar-cuenta',
          ...CAPTURA,
          alt: 'Final de Mi cuenta: antes terminaba en "Sesiones abiertas"; ahora debajo está "Borrar mi cuenta", con un aviso en rojo de lo que se borra, el campo para confirmar con la contraseña y el botón rojo "Borrar mi cuenta para siempre".',
        },
        detalles: [
          'Si tenés un plan pago que se sigue cobrando, Kodu te pide cancelarlo primero en Mi plan.',
          'El consumo y los pagos quedan registrados sin tus datos, para que las cuentas de la administración sigan cerrando.',
        ],
      },
    ],
  },
  {
    id: 'restablecer-entra',
    fecha: '2026-12-15',
    titulo: 'Elegís la contraseña nueva y ya estás adentro',
    resumen: 'Después de restablecer la contraseña con el enlace, Kodu te deja adentro sin pedirte que ingreses de nuevo.',
    pr: 72,
    novedades: [
      {
        id: 'sin-volver-a-ingresar',
        titulo: 'Un paso menos al recuperar la cuenta',
        descripcion:
          'Antes, después de elegir la contraseña nueva había que ir a Ingresar y escribir el email y la contraseña recién elegida. Ahora el enlace ya prueba que la cuenta es tuya: entrás directo y el botón te lleva a Mis recursos.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-15/restablecer-entra',
          ...CAPTURA,
          alt: 'Después de elegir la contraseña nueva: antes decía "Listo, ya tenés una contraseña nueva" con un botón "Ingresar"; ahora dice que ya entraste, que se cerraron las otras sesiones, y el botón es "Ir a Mis recursos".',
        },
        detalles: ['Si el ingreso estaba frenado por demasiados intentos, restablecer la contraseña lo libera.'],
      },
    ],
  },
  {
    id: 'csv-seguro',
    fecha: '2026-12-15',
    titulo: 'Las planillas del panel no ejecutan fórmulas ajenas',
    resumen: 'Los CSV que baja la administración ya no dejan que un texto escrito por un docente se convierta en fórmula de Excel.',
    pr: 71,
    novedades: [
      {
        id: 'formulas-neutralizadas',
        titulo: 'Texto que parece fórmula, queda como texto',
        descripcion:
          'Las trazas, el uso y las métricas se bajan en CSV. Si un texto escrito por un docente (por ejemplo, un pedido a la IA) empezaba con "=", Excel o Google Sheets lo tomaban como fórmula al abrir el archivo, y podía armar un link engañoso. Ahora esos textos se marcan para que la planilla los muestre tal cual.',
        categoria: 'cuenta',
        detalles: ['Los números, incluidos los negativos, siguen siendo números para poder sumarlos.'],
      },
    ],
  },
  {
    id: 'ctrl-s',
    fecha: '2026-12-15',
    titulo: 'Ctrl+S guarda tu recurso',
    resumen: 'En el editor, Ctrl+S (o Cmd+S en Mac) guarda en el acto en vez de abrir "Guardar página como…".',
    pr: 70,
    novedades: [
      {
        id: 'atajo-guardar',
        titulo: 'El atajo de siempre, ahora en Kodu',
        descripcion:
          'Kodu guarda solo mientras editás, pero muchos apretamos Ctrl+S por costumbre, y el navegador abría su ventana para bajar la página del editor. Ahora guarda lo pendiente en el momento y lo confirma con "Guardado" abajo del recurso.',
        categoria: 'editor',
      },
    ],
  },
  {
    id: 'ver-en-galeria',
    fecha: '2026-12-15',
    titulo: 'Del editor a tu recurso en la galería',
    resumen: 'Un recurso publicado tiene "Ver en la galería", que abre la galería justo en su tarjeta.',
    pr: 69,
    novedades: [
      {
        id: 'atajo-galeria',
        titulo: '"Ver en la galería"',
        descripcion:
          'Cuando publicás un recurso, al lado de la materia y el nivel aparece "Ver en la galería". Abre la galería ordenada por "Más nuevos" y marca tu tarjeta, para que la veas como la ven los demás docentes.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/ver-en-galeria',
          ...CAPTURA,
          alt: 'La galería abierta desde "Ver en la galería": antes cargaba arriba de todo, sin marcar nada; ahora baja hasta el recurso y lo marca con un borde violeta.',
        },
        detalles: ['Si tu recurso queda más allá de los primeros 24, la galería abre las tandas que hagan falta.'],
      },
    ],
  },
  {
    id: 'recordar-orden',
    fecha: '2026-12-15',
    titulo: 'Mis recursos recuerda cómo los ordenaste',
    resumen: 'Si ordenás por nombre o por visitas, la próxima vez que entres siguen así.',
    pr: 68,
    novedades: [
      {
        id: 'orden-recordado',
        titulo: 'El orden queda elegido',
        descripcion:
          'El orden de "Todos tus recursos" (últimos editados, más visitados o por nombre) se recuerda en tu navegador. Volver a "Últimos editados" deja todo como antes.',
        categoria: 'editor',
      },
    ],
  },
  {
    id: 'insertar-aula-virtual',
    fecha: '2026-12-15',
    titulo: 'Tu recurso, adentro de tu aula virtual',
    resumen: 'El diálogo del QR ahora da un código para insertar el recurso en Moodle, Google Sites o un blog.',
    pr: 67,
    novedades: [
      {
        id: 'codigo-insertar',
        titulo: '"Insertar en tu aula virtual"',
        descripcion:
          'Abajo del QR hay una opción plegada con el código para insertar. Lo copiás, lo pegás en el modo HTML de Moodle, Google Sites o tu blog, y los chicos usan el recurso ahí mismo, sin salir del aula virtual.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/insertar-aula',
          ...CAPTURA,
          alt: 'El diálogo del QR: antes terminaba en los botones Copiar link, Enviar por WhatsApp y Cerrar; ahora suma "Insertar en tu aula virtual", con el código del iframe y el botón "Copiar código".',
        },
      },
    ],
  },
  {
    id: 'admin-cerrar-sesiones',
    fecha: '2026-12-15',
    titulo: 'La administración puede cerrar las sesiones de un docente',
    resumen: 'Desde la ficha de un docente, "Cerrar todas sus sesiones" lo obliga a ingresar de nuevo en todos lados.',
    pr: 66,
    novedades: [
      {
        id: 'ficha-sesiones',
        titulo: '"Cerrar todas sus sesiones" en la ficha del docente',
        descripcion:
          'Si un docente avisa que alguien más entró a su cuenta, la administración de Kodu puede cerrarle todas las sesiones desde la pestaña Cuenta de su ficha. Junto con el enlace para elegir otra contraseña, recupera la cuenta sin depender del correo.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-15/admin-sesiones',
          ...CAPTURA,
          alt: 'Ficha de un docente en el panel, pestaña Cuenta: debajo de "Contraseña" aparece la tarjeta nueva "Sesiones" con el botón "Cerrar todas sus sesiones".',
        },
      },
    ],
  },
  {
    id: 'titulo-pestana-taller',
    fecha: '2026-12-15',
    titulo: 'El Taller de ideas también avisa en la pestaña',
    resumen: 'Mientras Kodu te responde en el Taller, la pestaña dice "Generando…" y después "✓ Listo".',
    pr: 65,
    novedades: [
      {
        id: 'pestana-taller',
        titulo: 'Mismo aviso en el Taller de ideas',
        descripcion:
          'Igual que en el editor: si te vas a otra pestaña mientras Kodu piensa la respuesta en el Taller, cuando termina la pestaña dice "✓ Listo" (o "Hubo un problema") hasta que volvés.',
        categoria: 'editor',
      },
    ],
  },
  {
    id: 'titulo-pestana',
    fecha: '2026-12-15',
    titulo: 'La pestaña te avisa cuando la IA termina',
    resumen: 'Mientras esperás en otra pestaña, la del editor dice "Generando…" y después "✓ Listo".',
    pr: 64,
    novedades: [
      {
        id: 'pestana-generando',
        titulo: '"Generando…" y "✓ Listo" en el título de la pestaña',
        descripcion:
          'Un pedido a la IA puede tardar un rato, y es normal irse a otra pestaña mientras tanto. Ahora la pestaña del editor dice "Generando…" mientras trabaja y "✓ Listo" (o "Hubo un problema") cuando termina, hasta que volvés a mirarla.',
        categoria: 'editor',
        detalles: ['La pestaña también se actualiza cuando le cambiás el título al recurso; antes quedaba el que tenía al abrirlo.'],
      },
    ],
  },
  {
    id: 'freno-login',
    fecha: '2026-12-15',
    titulo: 'Nadie puede probar contraseñas sin parar',
    resumen: 'Después de muchos intentos fallidos con el mismo email, el ingreso se frena unos minutos.',
    pr: 63,
    novedades: [
      {
        id: 'demasiados-intentos',
        titulo: 'Un freno contra quien adivina contraseñas',
        descripcion:
          'Hasta ahora se podía probar contraseñas para una cuenta todas las veces que se quisiera. Ahora, después de 8 intentos fallidos con el mismo email en 15 minutos, Kodu deja de aceptar contraseñas para ese email por un rato y dice cuánto falta, con la salida de recuperar la contraseña a mano.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-15/freno-login',
          ...CAPTURA,
          alt: 'Ingresar: antes, tras muchos intentos seguía diciendo "Email o contraseña incorrectos"; ahora dice "Hubo demasiados intentos con este email. Probá de nuevo en 15 minutos o recuperá tu contraseña."',
        },
        detalles: ['Entrar bien pone la cuenta de intentos en cero.'],
      },
    ],
  },
  {
    id: 'cerrar-sesiones',
    fecha: '2026-12-15',
    titulo: 'Cerrá tu sesión en la compu de la escuela',
    resumen: 'Desde Mi cuenta podés cerrar la sesión en todos los otros dispositivos, y cambiar la contraseña también las cierra.',
    pr: 62,
    novedades: [
      {
        id: 'sesiones-abiertas',
        titulo: '"Cerrar sesión en los otros dispositivos"',
        descripcion:
          'Si dejaste Kodu abierto en una compu compartida, en Mi cuenta hay un botón para cerrar la sesión en todos lados menos en el dispositivo que estás usando. Hasta ahora, una sesión abierta seguía andando hasta una semana aunque cambiaras la contraseña.',
        categoria: 'cuenta',
        comparacion: {
          base: '/novedades/2026-12-15/cerrar-sesiones',
          ...CAPTURA,
          alt: 'Mi cuenta: antes sólo tenía tus datos y la contraseña; ahora suma la tarjeta "Sesiones abiertas" con el botón "Cerrar sesión en los otros dispositivos".',
        },
        detalles: [
          'Cambiar la contraseña desde Mi cuenta cierra las otras sesiones; vos seguís adentro.',
          'Restablecerla con el enlace de "¿Olvidaste tu contraseña?" cierra todas.',
        ],
      },
    ],
  },
  {
    id: 'guardar-al-salir',
    fecha: '2026-12-15',
    titulo: 'Tus cambios en el código no se pierden al salir',
    resumen: 'Si salís del editor justo después de tocar el código, Kodu termina de guardarlo.',
    pr: 61,
    novedades: [
      {
        id: 'aviso-al-salir',
        titulo: 'Guardado al salir, también en recursos grandes',
        descripcion:
          'Kodu guarda lo que escribís en el código un instante después de que dejás de tipear. Si salías justo en ese instante, en los recursos grandes (la mayoría) el último cambio se perdía sin aviso. Ahora el navegador te avisa que hay cambios sin guardar y, si te quedás, se terminan de guardar.',
        categoria: 'editor',
        detalles: ['En recursos chicos se guarda solo al salir, sin preguntar nada.'],
      },
    ],
  },
  {
    id: 'deshacer-borrado',
    fecha: '2026-12-15',
    titulo: '¿Borraste algo sin querer? Deshacelo',
    resumen: 'Después de borrar un recurso o una idea, tenés unos segundos para deshacerlo.',
    pr: 60,
    novedades: [
      {
        id: 'aviso-deshacer',
        titulo: '"Borraste … · Deshacer"',
        descripcion:
          'Al confirmar el borrado, la tarjeta desaparece y abajo queda un aviso con "Deshacer" durante seis segundos. Si lo tocás, el recurso vuelve tal como estaba; si no, se borra. Funciona en Mis recursos y en Mis ideas del Taller.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/deshacer-borrado',
          ...CAPTURA,
          alt: 'Mis recursos: antes el tacho pedía "¿Seguro?" y borraba sin vuelta atrás; ahora, al borrar, aparece abajo "Borraste La célula animal (copia)" con un botón "Deshacer".',
        },
        detalles: [
          'Si cerrás la página o te vas a otra mientras está el aviso, el recurso se borra igual.',
          'Si borrás otro enseguida, el anterior se confirma y el aviso pasa al nuevo.',
        ],
      },
    ],
  },
  {
    id: 'galeria-mas-copiados',
    fecha: '2026-12-15',
    titulo: 'La galería, por lo más copiado',
    resumen: 'Los recursos de la comunidad también se pueden ordenar por "Más copiados".',
    pr: 59,
    novedades: [
      {
        id: 'orden-copiados',
        titulo: 'Lo que otros docentes ya se llevaron a su aula',
        descripcion:
          'Junto a "Más gustados" y "Más nuevos", la galería suma "Más copiados": primero aparecen los recursos que más docentes copiaron para adaptar a su clase.',
        categoria: 'galeria',
      },
    ],
  },
  {
    id: 'precios-para-docentes',
    fecha: '2026-12-15',
    titulo: '"Precios" te lleva a tu plan',
    resumen: 'Si tenés cuenta personal, el link a Precios abre directo la pestaña de docentes.',
    pr: 58,
    novedades: [
      {
        id: 'pestana-docentes',
        titulo: 'Directo a los planes para docentes',
        descripcion:
          'La página de precios arranca mostrando las bandas para colegios. Ahora, si entrás con tu cuenta personal, el link "Precios" de la barra abre directamente la pestaña "Para docentes". Además, la pestaña elegida queda en la dirección: si compartís el link, se abre en la misma.',
        categoria: 'estetica',
      },
    ],
  },
  {
    id: 'mostrar-contrasena-en-todos',
    fecha: '2026-12-15',
    titulo: '"Mostrar" en todas las contraseñas',
    resumen: 'El botón para ver la contraseña también está en Mi cuenta y al recuperar la contraseña.',
    pr: 57,
    novedades: [
      {
        id: 'campo-contrasena',
        titulo: 'Ver lo que escribís, en todos lados',
        descripcion:
          'El botón "Mostrar" que se sumó al registro y al ingreso ahora también está al cambiar la contraseña en Mi cuenta y al elegir una nueva desde el enlace de recuperación.',
        categoria: 'accesibilidad',
      },
    ],
  },
  {
    id: 'registro-errores-en-campo',
    fecha: '2026-12-15',
    titulo: 'Crear cuenta e ingresar, sin adivinar qué falló',
    resumen: 'Los errores del registro y del ingreso aparecen al lado del campo a corregir, y la contraseña se puede mostrar.',
    pr: 56,
    novedades: [
      {
        id: 'errores-por-campo',
        titulo: 'Cada error, en su campo',
        descripcion:
          'Antes había un solo cartel al pie que mostraba un error por vez: corregías el email y recién ahí te enterabas de que la contraseña era corta. Ahora se marcan todos los campos con problemas a la vez, cada uno con su mensaje, y el cursor va al primero. Además, un botón "Mostrar" deja ver la contraseña mientras la escribís en el celular.',
        categoria: 'accesibilidad',
        comparacion: {
          base: '/novedades/2026-12-15/registro-errores',
          ancho: 480,
          alto: 640,
          alt: 'Formulario de registro con email y contraseña mal: antes, un cartel al pie decía solo "Ingresá un email válido"; ahora los dos campos aparecen en rojo con su mensaje y la contraseña tiene un botón "Mostrar".',
        },
        detalles: ['Los lectores de pantalla leen el error al enfocar el campo.'],
      },
    ],
  },
  {
    id: 'org-mas-circulan',
    fecha: '2026-12-15',
    titulo: 'Las instituciones ven qué recursos de sus docentes circulan',
    resumen: 'El panel de cada institución muestra lo que sus docentes publicaron y más se abre y se copia.',
    pr: 55,
    novedades: [
      {
        id: 'org-lo-que-mas-circula',
        titulo: '"Lo que más circula", también en el panel de la escuela',
        descripcion:
          'Quien administra una escuela o una red ve, arriba de la lista de docentes, los recursos que su equipo publicó en la galería con más visitas y copias. Lo privado de cada docente no aparece.',
        categoria: 'instituciones',
        comparacion: {
          base: '/novedades/2026-12-15/org-circula',
          ...CAPTURA,
          alt: 'Panel de una escuela: arriba de "Docentes", una sección nueva "Lo que más circula" con recursos, autora, visitas y copias.',
        },
      },
    ],
  },
  {
    id: 'admin-mas-circulan',
    fecha: '2026-12-15',
    titulo: 'Qué recursos llegan más a las aulas',
    resumen: 'El resumen del panel de administración muestra los recursos con más visitas y copias.',
    pr: 54,
    novedades: [
      {
        id: 'lo-que-mas-circula',
        titulo: '"Lo que más circula"',
        descripcion:
          'Con los nuevos contadores de visitas y copias, el resumen de /admin suma una tarjeta con los seis recursos que más se abren y se copian, con su autor. Sirve para ver qué funciona en las aulas y a quién reconocer.',
        categoria: 'instituciones',
        comparacion: {
          base: '/novedades/2026-12-15/mas-circulan',
          ...CAPTURA,
          alt: 'Resumen del panel de administración: abajo, una tarjeta nueva "Lo que más circula" con recursos, autor, visitas y copias.',
        },
      },
    ],
  },
  {
    id: 'proximo-recurso',
    fecha: '2026-12-15',
    titulo: 'Ideas para tu segundo recurso',
    resumen: 'Con un solo recurso, Mis recursos ya no queda vacío: muestra ejemplos y el camino al Taller de ideas.',
    pr: 53,
    novedades: [
      {
        id: 'seccion-proximo-recurso',
        titulo: '"Para tu próximo recurso"',
        descripcion:
          'Después del primer recurso, debajo de la tarjeta grande no había nada. Ahora aparecen los ejemplos de Kodu para inspirarte y un acceso al Taller de ideas. Si tu recurso es la copia de un ejemplo, ese no se repite. Cuando ya tenés dos o más, aparece la lista de siempre.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/proximo-recurso',
          ...CAPTURA,
          alt: 'Mis recursos con un solo recurso: antes, debajo quedaba vacío; ahora hay una sección "Para tu próximo recurso" con dos ejemplos y un link al Taller de ideas.',
        },
      },
    ],
  },
  {
    id: 'ahorro-plan-anual',
    fecha: '2026-12-15',
    titulo: 'Cuánto ahorrás con el plan anual',
    resumen: 'En Mi plan, el plan anual dice cuánto equivale por mes y cuánto ahorrás en el año.',
    pr: 52,
    novedades: [
      {
        id: 'texto-ahorro',
        titulo: 'Sin hacer la cuenta',
        descripcion:
          'Al lado de "Mensual" y "Anual" no se veía si el anual convenía: había que multiplicar. Ahora Mi plan lo dice, por ejemplo: "Equivale a $ 6.583 por mes: ahorrás $ 15.800 en el año".',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/ahorro-anual',
          ancho: 700,
          alto: 260,
          alt: 'Tarjeta de Mi plan con "Anual" elegido: ahora, debajo, dice cuánto equivale por mes y cuánto se ahorra en el año.',
        },
      },
    ],
  },
  {
    id: 'titulos-buscadores',
    fecha: '2026-12-15',
    titulo: 'Mejores títulos y descripciones para los buscadores',
    resumen: 'La portada dice qué es Kodu en el título, y los recursos publicados llevan descripción para Google.',
    pr: 51,
    novedades: [
      {
        id: 'titulo-portada',
        titulo: 'Qué es Kodu, desde el título',
        descripcion:
          'La pestaña y el resultado de Google de la portada decían solo "Kodu". Ahora dicen "Kodu · Recursos interactivos para tu clase, hechos con IA". Además, el link público de cada recurso le pasa a los buscadores la descripción que escribiste en el editor, y su dirección oficial.',
        categoria: 'rendimiento',
        detalles: ['Si el recurso ya trae su propia descripción, se respeta.'],
      },
    ],
  },
  {
    id: 'sitemap-precios-ejemplos',
    fecha: '2026-12-15',
    titulo: 'Kodu, más fácil de encontrar en Google',
    resumen: 'El mapa del sitio para buscadores ahora incluye los precios, el alta de instituciones y los ejemplos de Kodu.',
    pr: 50,
    novedades: [
      {
        id: 'mapa-del-sitio',
        titulo: 'Más páginas en el mapa del sitio',
        descripcion:
          'Google usa el mapa del sitio para saber qué páginas existen. Faltaban algunas de las más importantes: Precios, el alta para instituciones, el registro y los tres ejemplos interactivos que armó el equipo de Kodu.',
        categoria: 'rendimiento',
        detalles: ['Los recursos de los docentes siguen sin anunciarse en el mapa: la galería los muestra, pero Kodu no empuja el nombre de nadie a los buscadores.'],
      },
    ],
  },
  {
    id: 'compartir-whatsapp',
    fecha: '2026-12-15',
    titulo: 'Compartir el recurso en un toque',
    resumen: 'Mandá el link por WhatsApp desde el QR, y en el celular usá el menú de compartir del teléfono.',
    pr: 49,
    novedades: [
      {
        id: 'enviar-por-whatsapp',
        titulo: 'Enviar por WhatsApp y compartir desde el celular',
        descripcion:
          'La ventana del QR suma "Enviar por WhatsApp", que abre el mensaje con el nombre del recurso y el link listo para el grupo del curso o de las familias. Y en el celular, "Copiar URL" pasa a ser "Compartir": abre el menú del teléfono para mandarlo por WhatsApp, Classroom o mail sin copiar y pegar.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/compartir',
          ancho: 520,
          alto: 580,
          alt: 'Ventana del QR: antes tenía "Copiar link" y "Cerrar"; ahora suma "Enviar por WhatsApp".',
        },
      },
    ],
  },
  {
    id: 'contador-copias',
    fecha: '2026-12-15',
    titulo: 'Cuántos docentes copiaron tu recurso',
    resumen: 'La galería y Mis recursos muestran cuántas veces otros docentes copiaron cada recurso.',
    pr: 48,
    novedades: [
      {
        id: 'copias-en-galeria',
        titulo: 'Las copias, a la vista',
        descripcion:
          'Cada vez que otro docente copia un recurso de la galería, Kodu lo cuenta. El número aparece en la tarjeta de la galería, al lado de los me gusta, y en Mis recursos del autor: es la mejor señal de que lo que armaste les sirvió a otros.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/copias',
          ancho: 1160,
          alto: 405,
          alt: 'Tarjetas de la galería: ahora, junto a los me gusta, un ícono de copia con el número de veces que se copió cada recurso (27, 3 y 1).',
        },
        detalles: ['Las copias que hacés de tus propios recursos no cuentan.'],
      },
    ],
  },
  {
    id: 'ordenar-mis-recursos',
    fecha: '2026-12-15',
    titulo: 'Ordenar Mis recursos',
    resumen: 'Tus recursos se pueden ordenar por últimos editados, más visitados o por nombre.',
    pr: 47,
    novedades: [
      {
        id: 'selector-orden',
        titulo: 'Más visitados primero, o de la A a la Z',
        descripcion:
          'Junto al buscador de Mis recursos hay un selector para ordenar la lista: los últimos que editaste (como siempre), los que más veces abrieron tus alumnos, o por nombre.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/ordenar-recursos',
          ...CAPTURA,
          alt: 'Mis recursos: ahora hay un selector "Ordenar" con "Más visitados" elegido, y primero aparece el recurso con 120 visitas.',
        },
      },
    ],
  },
  {
    id: 'celula-mas-liviana',
    fecha: '2026-12-15',
    titulo: 'La célula 3D carga con menos datos',
    resumen: 'El modelo 3D del ejemplo de la célula pesa 0,9 MB en vez de 3,4 MB, y se ve igual.',
    pr: 46,
    novedades: [
      {
        id: 'modelo-comprimido',
        titulo: 'Menos megas para abrir la portada y la célula',
        descripcion:
          'La portada de Kodu y el ejemplo de la célula animal bajaban un modelo 3D de 3,4 MB. Ahora viaja comprimido: abrir la página baja unos 2,4 MB menos, algo que se nota con datos móviles o con el wifi de la escuela. El modelo, las etiquetas y los controles quedan exactamente iguales.',
        categoria: 'rendimiento',
        detalles: [
          'En nuestra prueba, la página de la célula pasó de 3,9 MB a 1,5 MB.',
          'Las copias que ya habías hecho de la célula siguen funcionando como antes.',
        ],
      },
    ],
  },
  {
    id: 'aviso-materia-nivel',
    fecha: '2026-12-15',
    titulo: 'Que tu recurso publicado aparezca en los filtros',
    resumen: 'Si publicás un recurso sin materia o sin nivel, el editor te avisa qué falta.',
    pr: 45,
    novedades: [
      {
        id: 'aviso-filtros-galeria',
        titulo: 'Un aviso cuando falta la materia o el nivel',
        descripcion:
          'La galería se filtra por materia y nivel, así que un recurso publicado sin esos datos queda afuera de los filtros. Ahora el editor marca el campo que falta y te lo dice abajo de la vista previa; apenas lo elegís, el aviso se va.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/materia-nivel',
          ancho: 880,
          alto: 200,
          alt: 'Pie del editor de un recurso publicado sin nivel: antes no pasaba nada; ahora el selector de nivel aparece marcado y un aviso dice "Elegí el nivel para que otros docentes encuentren este recurso".',
        },
      },
    ],
  },
  {
    id: 'busqueda-sin-tildes',
    fecha: '2026-12-15',
    titulo: 'Buscar sin preocuparse por las tildes',
    resumen: 'Los buscadores de Kodu encuentran "célula" aunque escribas "celula".',
    pr: 44,
    novedades: [
      {
        id: 'buscadores-sin-acentos',
        titulo: 'Las tildes ya no esconden resultados',
        descripcion:
          'Antes, buscar "celula" en la galería no encontraba "La célula animal" porque faltaba la tilde. Ahora la galería, Mis recursos y los buscadores del panel de administración comparan sin acentos ni mayúsculas.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/busqueda-tildes',
          ...CAPTURA,
          alt: 'Galería con la búsqueda "celula": antes decía que no había recursos; ahora aparece "La célula animal".',
        },
      },
    ],
  },
  {
    id: 'invitacion-no-disponible',
    fecha: '2026-12-15',
    titulo: 'Invitaciones vencidas, mejor explicadas',
    resumen: 'Cuando un enlace de invitación ya no sirve, la página lo dice una sola vez y cuenta por qué puede pasar.',
    pr: 43,
    novedades: [
      {
        id: 'texto-invitacion',
        titulo: 'Un cartel más claro para las invitaciones que ya no sirven',
        descripcion:
          'Antes el título y el texto repetían lo mismo. Ahora dice "Invitación no disponible", explica que una invitación puede vencer, llegar a su límite de usos o ser dada de baja, y si ya tenés la sesión abierta te lleva a Mis recursos en lugar de pedirte que inicies sesión.',
        categoria: 'instituciones',
        comparacion: {
          base: '/novedades/2026-12-15/invitacion',
          ancho: 800,
          alto: 360,
          alt: 'Página de invitación: antes decía "Este enlace no sirve" y repetía la frase; ahora dice "Invitación no disponible" con una explicación corta.',
        },
      },
    ],
  },
  {
    id: 'visitas-link',
    fecha: '2026-12-15',
    titulo: 'Cuántas veces abrieron tu recurso',
    resumen: 'En Mis recursos ahora ves cuántas veces se abrió el link público de cada recurso.',
    pr: 42,
    novedades: [
      {
        id: 'contador-de-visitas',
        titulo: 'Un contador de visitas al link',
        descripcion:
          'Cada vez que alguien abre el link público de un recurso, Kodu suma una visita. La ves en la tarjeta del recurso en Mis recursos, así sabés si tus alumnos llegaron a abrirlo.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/visitas',
          ...CAPTURA,
          alt: 'Mis recursos: antes la tarjeta no decía nada de visitas; ahora muestra un ojito con "27 visitas al link".',
        },
        detalles: [
          'Tus propias aperturas no cuentan, y tampoco las de buscadores y robots.',
          'No se guarda nada de quién abrió el recurso: solo el número.',
        ],
      },
    ],
  },
  {
    id: 'galeria-mas-nuevos',
    fecha: '2026-12-15',
    titulo: 'La galería, también por lo más nuevo',
    resumen: 'Los recursos de la comunidad se pueden ordenar por "Más gustados" o por "Más nuevos".',
    pr: 41,
    novedades: [
      {
        id: 'orden-comunidad',
        titulo: '"Más gustados" o "Más nuevos"',
        descripcion:
          'La comunidad se ordenaba siempre por "me gusta", y un recurso recién publicado arranca con cero: quedaba al fondo y casi nadie lo veía. Ahora, al lado de "De la comunidad", se puede pasar a "Más nuevos" para ver lo último que compartieron otros docentes.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/galeria-orden',
          ...CAPTURA,
          alt: 'La sección De la comunidad: antes no había forma de ordenar; ahora, a la derecha, hay dos botones: "Más gustados" y "Más nuevos".',
        },
        detalles: ['La búsqueda, los filtros y "Ver más" funcionan igual en los dos órdenes.'],
      },
    ],
  },
  {
    id: 'qr-para-clase',
    fecha: '2026-12-15',
    titulo: 'Un QR para que la clase entre de una',
    resumen: 'El editor muestra un código QR grande del link del recurso, para proyectarlo y que los chicos entren con el celular.',
    pr: 40,
    novedades: [
      {
        id: 'boton-qr',
        titulo: 'Botón "QR" en el editor',
        descripcion:
          'Dictar un link en el aula es lento y siempre alguien se equivoca en una letra. Ahora, junto a "Copiar URL" y "Abrir", hay un botón "QR": muestra el código grande, listo para el proyector o la pizarra digital. Los chicos lo escanean con la cámara del celular y entran directo al recurso.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/qr',
          ...CAPTURA,
          alt: 'El editor: antes no había forma de mostrar un QR; ahora el botón "QR" abre un recuadro con el código grande, el link y los botones "Copiar link" y "Cerrar".',
        },
        detalles: [
          'El código se dibuja en el servidor, así se ve nítido en cualquier proyector.',
          'Se cierra con Escape o tocando afuera.',
        ],
      },
    ],
  },
  {
    id: 'movimientos-con-recurso',
    fecha: '2026-12-15',
    titulo: 'En qué se fueron tus créditos',
    resumen: 'En "Mi plan", cada gasto de créditos dice en qué recurso fue y para qué.',
    pr: 39,
    novedades: [
      {
        id: 'uso-con-recurso',
        titulo: 'Movimientos con nombre y apellido',
        descripcion:
          'La lista de movimientos de "Mi plan" decía "Uso" en cada gasto, sin más. Ahora cada uno muestra el recurso (con un enlace para abrirlo) y qué se hizo: recurso nuevo, cambio pedido en el chat, otra versión, la lista de pruebas o el Taller de ideas. Así se entiende de un vistazo en qué conviene gastar los créditos.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/movimientos',
          ...CAPTURA,
          alt: 'Movimientos recientes en Mi plan: antes cada gasto decía "Uso"; ahora dice "La célula animal (copia) · Recurso nuevo", "Taller de ideas", etc.',
        },
        detalles: ['Los gastos viejos, de antes de que Kodu guardara ese dato, siguen diciendo "Uso".'],
      },
    ],
  },
  {
    id: 'reglas-plegadas',
    fecha: '2026-12-15',
    titulo: 'Reglas: primero las tuyas',
    resumen: 'En "Reglas y contexto", las reglas técnicas de la institución quedan plegadas y lo que se ve primero son las tuyas.',
    pr: 38,
    novedades: [
      {
        id: 'reglas-institucionales-plegadas',
        titulo: 'Las reglas institucionales, a un clic',
        descripcion:
          'La página de reglas mostraba abiertas las cinco reglas de la institución: instrucciones técnicas para la IA, con palabras como "autoportante" o "CDN", que el docente no puede cambiar y que ocupaban más lugar que sus propias reglas. Ahora quedan plegadas detrás de "Ver las 5 reglas": siguen a mano para quien quiera saber con qué criterios trabaja Kodu.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/reglas-plegadas',
          ...CAPTURA,
          alt: 'Reglas y contexto: antes las cinco reglas institucionales ocupaban media pantalla con texto técnico; ahora queda sólo el enlace "Ver las 5 reglas".',
        },
        detalles: ['Quien administra Kodu las sigue viendo abiertas, porque son las que edita.'],
      },
    ],
  },
  {
    id: 'panel-institucion',
    fecha: '2026-12-15',
    titulo: 'El panel de la institución, en palabras claras',
    resumen: '"Mi organización" explica mejor cómo se suman los docentes, y desde el plan se vuelve con un clic.',
    pr: 37,
    novedades: [
      {
        id: 'emails-autorizados',
        titulo: '"Emails autorizados" y "Cómo se suman los docentes"',
        descripcion:
          'En "Mi organización", la sección "Acceso" ahora se llama "Cómo se suman los docentes", y "Lista blanca" pasó a ser "Emails autorizados", con una explicación más directa. Son las mismas opciones de siempre (emails, enlaces de invitación y dominios), contadas como lo diría cualquiera en la escuela.',
        categoria: 'instituciones',
        comparacion: {
          base: '/novedades/2026-12-15/panel-institucion',
          ...CAPTURA,
          alt: 'Mi organización: antes la sección decía "Acceso" y "Lista blanca"; ahora dice "Cómo se suman los docentes" y "Emails autorizados".',
        },
        detalles: ['"Plan y facturación" tiene arriba un enlace para volver a "Mi organización".'],
      },
    ],
  },
  {
    id: 'datos-fiscales',
    fecha: '2026-12-15',
    titulo: 'Corregir los datos de facturación sin volver a pagar',
    resumen: 'Las instituciones con el plan activo ya pueden actualizar razón social, CUIT y condición frente al IVA.',
    pr: 36,
    novedades: [
      {
        id: 'guardar-datos-fiscales',
        titulo: '"Guardar datos de facturación" en el plan de la institución',
        descripcion:
          'En "Plan y facturación", la razón social, el CUIT y la condición frente al IVA se veían editables, pero sólo se guardaban al contratar. Con el plan ya activo, lo que se escribía no iba a ningún lado y la próxima factura salía con los datos viejos. Ahora hay un botón para guardarlos: Kodu revisa que el CUIT sea válido, lo deja con guiones y lo usa desde la próxima factura.',
        categoria: 'instituciones',
        comparacion: {
          base: '/novedades/2026-12-15/datos-fiscales',
          ...CAPTURA,
          alt: 'Plan de la institución: antes los datos de facturación no tenían botón para guardarse; ahora hay un botón "Guardar datos de facturación" y un aviso de que se guardaron.',
        },
      },
    ],
  },
  {
    id: 'taller-celular',
    fecha: '2026-12-15',
    titulo: 'El Taller de ideas, de un vistazo en el celular',
    resumen: 'En el celular, las dos formas de arrancar el Taller entran juntas en la primera pantalla.',
    pr: 35,
    novedades: [
      {
        id: 'puertas-taller-celular',
        titulo: 'Las dos puertas del Taller, a la vista',
        descripcion:
          'En el celular, el dibujo de "Tengo el tema" ocupaba tanto que "Ya tengo la idea" quedaba abajo de todo, y había que bajar para enterarse de que existía otra opción. Ahora los dibujos son más bajos y las dos opciones se ven apenas entrás.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/taller-celular',
          ancho: 390,
          alto: 844,
          alt: 'El Taller de ideas en un celular: antes la segunda opción quedaba cortada abajo; ahora "Tengo el tema" y "Ya tengo la idea" se ven completas.',
        },
      },
    ],
  },
  {
    id: 'novedades-por-dia',
    fecha: '2026-12-15',
    titulo: 'Novedades más fáciles de recorrer',
    resumen: 'En esta página, la fecha aparece una sola vez por día en lugar de repetirse en cada entrega.',
    pr: 34,
    novedades: [
      {
        id: 'fecha-una-vez',
        titulo: 'La fecha, una vez por día',
        descripcion:
          'Con muchas mejoras el mismo día, cada entrega repetía "15 de diciembre de 2026" al costado y la columna se llenaba de lo mismo. Ahora la fecha va sólo en la primera entrega de cada día y el resto muestra únicamente su número. Si filtrás por tema, la fecha pasa a la primera entrega que queda a la vista.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/novedades-fecha',
          ...CAPTURA,
          alt: 'La columna izquierda de Novedades: antes cada entrega repetía la fecha; ahora sólo dice "Entrega #32", "Entrega #31", etc.',
        },
      },
    ],
  },
  {
    id: 'privados-fuera-de-buscadores',
    fecha: '2026-12-15',
    titulo: 'Los recursos privados no aparecen en Google',
    resumen: 'Compartir el link de un recurso privado ya no lo expone a los buscadores.',
    pr: 33,
    novedades: [
      {
        id: 'noindex-privados',
        titulo: 'Privado de verdad, aunque compartas el link',
        descripcion:
          'Un recurso privado se puede compartir por link con un curso o con las familias. Si ese link terminaba publicado en una página abierta, Google lo podía indexar como cualquier otra página. Ahora los recursos privados les piden a los buscadores que no los muestren. Los publicados en la galería siguen igual.',
        categoria: 'galeria',
        detalles: ['La descarga para usar sin internet tampoco aparece en buscadores.'],
      },
    ],
  },
  {
    id: 'galeria-ver-mas',
    fecha: '2026-12-15',
    titulo: 'La galería ya no tiene techo',
    resumen: 'La galería muestra los recursos de a tandas con "Ver más", y la búsqueda encuentra todos, no sólo los primeros 60.',
    pr: 32,
    novedades: [
      {
        id: 'ver-mas-recursos',
        titulo: '"Ver más recursos" en la galería',
        descripcion:
          'La galería mostraba sólo los 60 recursos más votados: el resto no aparecía ni buscándolo por nombre. Ahora entran todos, se ven de a 24 con un botón "Ver más recursos" que avisa cuántos quedan, y la búsqueda y los filtros revisan la galería entera.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/galeria-ver-mas',
          ...CAPTURA,
          alt: 'El final de la galería: antes la lista seguía de largo; ahora, después de 24 recursos, aparece el botón "Ver más recursos · quedan 8".',
        },
        detalles: [
          'Las portadas de las tandas siguientes no se descargan hasta que las pedís.',
          'Con teclado, "Ver más" lleva directo al primer recurso nuevo.',
        ],
      },
    ],
  },
  {
    id: 'icono-link-publico',
    fecha: '2026-12-15',
    titulo: 'El ícono de Kodu en los links compartidos',
    resumen: 'La pestaña de un recurso abierto por su link público ahora muestra el ícono de Kodu.',
    pr: 31,
    novedades: [
      {
        id: 'favicon-ico',
        titulo: 'Ícono en la pestaña de los recursos',
        descripcion:
          'Cuando un alumno abría un recurso por su link, la pestaña del navegador quedaba con el ícono genérico, porque el navegador buscaba un archivo de ícono que Kodu no tenía. Ahora lo tiene, y la pestaña muestra la K de Kodu: es más fácil encontrarla entre muchas pestañas abiertas.',
        categoria: 'estetica',
      },
    ],
  },
  {
    id: 'descargar-sin-internet',
    fecha: '2026-12-15',
    titulo: 'Recursos para el aula sin internet',
    resumen: 'Cada recurso se puede descargar como un archivo que se abre con doble clic, aunque no haya conexión.',
    pr: 30,
    novedades: [
      {
        id: 'boton-descargar',
        titulo: 'Botón "Descargar" en el editor',
        descripcion:
          'Muchas aulas no tienen internet, o lo tienen a ratos. Ahora, junto a "Copiar URL" y "Abrir", hay un botón "Descargar" que baja el recurso como un solo archivo .html con todo adentro: estilos, íconos y tipografías. Se lleva en un pendrive o se deja en el escritorio de la compu del aula y se abre con doble clic, sin conexión.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/descargar',
          ...CAPTURA,
          alt: 'Barra del editor: antes terminaba en "Copiar URL" y "Abrir"; ahora suma un botón "Descargar" con una flecha hacia abajo.',
        },
        detalles: [
          'El archivo lleva el nombre del recurso, por ejemplo "Fracciones para 3.º A.html".',
          'Los recursos con escenas 3D, como la célula, todavía necesitan internet para cargar los modelos.',
          'En el celular el botón queda en el renglón de la portada, como un ícono.',
        ],
      },
    ],
  },
  {
    id: 'copiar-sin-sesion',
    fecha: '2026-12-15',
    titulo: 'Duplicar desde la galería, aunque no hayas entrado',
    resumen: 'Si tocás "Duplicar" sin haber iniciado sesión, Kodu te pide entrar y después termina la copia solo.',
    pr: 29,
    novedades: [
      {
        id: 'copia-despues-del-login',
        titulo: 'La copia te espera del otro lado del login',
        descripcion:
          'Antes, un docente que veía un recurso en la galería y tocaba "Duplicar" sin haber entrado iba al login y después volvía a la galería, sin la copia y teniendo que buscar el recurso otra vez. Ahora, al entrar (con correo o con Google), la copia se hace sola y se abre en el editor.',
        categoria: 'galeria',
        detalles: [
          'Si todavía no tenés cuenta, el link "Registrate" del login también recuerda qué recurso querías copiar.',
          'Volver atrás desde el editor no hace una segunda copia.',
        ],
      },
    ],
  },
  {
    id: 'copia-propia',
    fecha: '2026-12-15',
    titulo: 'Copiá tus propios recursos',
    resumen: 'Un recurso que armaste para un curso ahora se copia en un toque para adaptarlo a otro, sin tocar el original.',
    pr: 28,
    novedades: [
      {
        id: 'hacer-una-copia',
        titulo: '"Hacer una copia" en Mis recursos',
        descripcion:
          'Hasta ahora sólo se podían copiar los recursos de la galería. Ahora cada recurso tuyo tiene un botón para hacer una copia: se abre directo en el editor, privada, con el mismo contenido y la misma portada. Sirve para armar la versión de 3.º B a partir de la de 3.º A, o para probar un cambio grande sin arriesgar lo que ya funciona.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/copia-propia',
          ...CAPTURA,
          alt: 'Mis recursos: antes la tarjeta del último recurso editado no tenía botones; ahora tiene abrir el link público, hacer una copia y borrar.',
        },
        detalles: [
          'El recurso que aparece destacado arriba (el último que editaste) ahora también tiene el link público y el botón de borrar, que antes sólo estaban en la lista de abajo.',
          'Copiar una copia no apila "(copia) (copia)" en el título.',
        ],
      },
    ],
  },
  {
    id: 'admin-accesible',
    fecha: '2026-12-15',
    titulo: 'El panel de administración, accesible también',
    resumen: 'El panel de admin y el editor pasan la misma revisión de accesibilidad que el resto de Kodu.',
    pr: 27,
    novedades: [
      {
        id: 'avisos-ambar-oscuro',
        titulo: 'Los avisos amarillos se leen en modo oscuro',
        descripcion:
          'En modo oscuro, los avisos de color ámbar (por ejemplo, el de la facturación automática en Facturación) tenían el texto naranja oscuro sobre fondo marrón, muy difícil de leer. Ahora el texto es de un ámbar claro que contrasta bien.',
        categoria: 'accesibilidad',
        comparacion: {
          base: '/novedades/2026-12-15/accesibilidad-admin',
          ...CAPTURA,
          alt: 'Facturación en modo oscuro: antes el aviso de facturación automática tenía texto naranja oscuro sobre marrón; ahora el texto es ámbar claro y se lee bien.',
        },
        detalles: [
          'Los filtros de Facturación (estado, medio de pago y mes) y el selector de modo en Generación ahora tienen nombre para lectores de pantalla.',
          'Las tablas anchas de Uso se pueden recorrer con el teclado.',
          'Los enlaces dentro de textos en Generación están subrayados, no sólo de otro color.',
          'La animación del orbe en el chat y en el taller de ideas ya no aparece como una imagen sin descripción.',
        ],
      },
    ],
  },
  {
    id: 'portada-contraste',
    fecha: '2026-12-15',
    titulo: 'La portada, legible para todos',
    resumen: 'Los últimos textos con poco contraste de la portada ya se leen bien.',
    pr: 26,
    novedades: [
      {
        id: 'contraste-portada',
        titulo: 'Números de los pasos y textos chicos con más contraste',
        descripcion:
          'Revisamos la accesibilidad de 26 pantallas de Kodu, en modo claro y oscuro, y sólo la portada tenía textos difíciles de leer: el "01" y el "03" de los pasos, en un dorado muy claro sobre blanco, y dos textos chicos del ejemplo de arriba. Ahora el dorado es más tostado y esos textos son más oscuros, sin perder el estilo.',
        categoria: 'accesibilidad',
        comparacion: {
          base: '/novedades/2026-12-15/portada-contraste',
          ...CAPTURA,
          alt: 'Los tres pasos de la portada: antes el "01" y el "03" eran de un dorado muy claro; ahora son de un dorado más oscuro que se lee bien sobre blanco.',
        },
      },
    ],
  },
  {
    id: 'tipografias-propias',
    fecha: '2026-12-15',
    titulo: 'Kodu carga sus letras por su cuenta',
    resumen: 'Las tipografías de Kodu ya no se piden a Google: la página aparece antes y nadie más se entera de lo que mirás.',
    pr: 25,
    novedades: [
      {
        id: 'fuentes-locales',
        titulo: 'Tipografías servidas por Kodu',
        descripcion:
          'Cada página de Kodu le pedía las letras a Google Fonts antes de mostrarse. Ahora las sirve Kodu mismo: hay un pedido menos a otro sitio antes de ver la página, funciona aunque la red de la escuela bloquee Google Fonts, y ese servicio ya no se entera de qué páginas abre cada docente. Se ven exactamente igual que antes.',
        categoria: 'rendimiento',
        detalles: ['Los recursos que crea la IA siguen usando sus propias tipografías, como hasta ahora.'],
      },
    ],
  },
  {
    id: 'compartir-con-portada',
    fecha: '2026-12-15',
    titulo: 'Los enlaces que compartís muestran el recurso',
    resumen: 'Al pegar el enlace de un recurso en WhatsApp o en el aula virtual, aparece su nombre, su descripción y su portada.',
    pr: 24,
    novedades: [
      {
        id: 'vista-previa-del-enlace',
        titulo: 'Nombre, descripción y portada en la vista previa',
        descripcion:
          'Cuando compartías el enlace de un recurso ("Copiar URL"), la tarjeta que armaban WhatsApp, el correo o el aula virtual salía sin imagen y con un título cualquiera. Ahora muestra el nombre del recurso, su descripción y su portada, o la imagen de Kodu si todavía no tiene portada.',
        categoria: 'galeria',
        detalles: ['Si el recurso ya trae sus propias etiquetas para compartir, Kodu no las pisa.'],
      },
    ],
  },
  {
    id: 'galeria-sin-resultados',
    fecha: '2026-12-15',
    titulo: 'Cuando la galería no encuentra nada, te da una salida',
    resumen: 'Una búsqueda sin resultados ahora ofrece ver todo o crear ese recurso con Kodu.',
    pr: 23,
    novedades: [
      {
        id: 'busqueda-vacia',
        titulo: '"Todavía no hay recursos con eso", con dos caminos',
        descripcion:
          'Si buscabas algo que la galería no tenía, quedaba sólo una línea gris. Ahora hay un botón para volver a ver toda la galería (borra la búsqueda y los filtros) y otro para crear ese recurso con Kodu.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/galeria-sin-resultados',
          ...CAPTURA,
          alt: 'La galería con una búsqueda sin resultados: antes, una línea gris; ahora, una tarjeta con ilustración y los botones "Ver toda la galería" y "Crear mi cuenta y armarlo".',
        },
      },
    ],
  },
  {
    id: 'barra-mi-cuenta',
    fecha: '2026-12-15',
    titulo: 'La barra ya no marca "Recursos" en Mi cuenta',
    resumen: 'Un detalle: en Mi cuenta, la barra de arriba marcaba "Recursos" como si estuvieras ahí.',
    pr: 22,
    novedades: [
      {
        id: 'barra-sin-marca-en-cuenta',
        titulo: 'Sólo se marca la sección en la que estás',
        descripcion:
          'Al entrar a Mi cuenta, la barra de arriba seguía resaltando "Recursos". Ahora no marca ninguna sección, igual que en Reglas de la IA.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/barra-mi-cuenta',
          ancho: 375,
          alto: 800,
          alt: 'Mi cuenta en un celular, en modo oscuro: antes "Recursos" aparecía resaltado en la barra; ahora no se resalta ninguna sección.',
        },
      },
    ],
  },
  {
    id: 'mi-cuenta',
    fecha: '2026-12-15',
    titulo: 'Mi cuenta: tu nombre y tu contraseña',
    resumen: 'Ya podés cambiar tu nombre y tu contraseña sin pedírselo a nadie.',
    pr: 21,
    novedades: [
      {
        id: 'pagina-mi-cuenta',
        titulo: '"Mi cuenta" en el menú de tu perfil',
        descripcion:
          'No había dónde corregir el nombre con el que aparecés en la galería ni cambiar la contraseña. Ahora, en el menú de tu perfil, "Mi cuenta" te deja hacer las dos cosas. Para cambiar la contraseña te pide la actual. Si entrás con Google, podés crear una contraseña para entrar también con tu email.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/mi-cuenta',
          ...CAPTURA,
          alt: 'El menú del perfil abierto: antes iba de "Reglas de la IA" a "Salir"; ahora suma "Mi cuenta" arriba de todo.',
        },
      },
    ],
  },
  {
    id: 'recuperar-contrasena',
    fecha: '2026-12-15',
    titulo: 'Recuperar la contraseña',
    resumen: 'Si te olvidás la contraseña, ya no quedás afuera: pedís un enlace y elegís una nueva.',
    pr: 20,
    novedades: [
      {
        id: 'olvide-contrasena',
        titulo: '"¿Te olvidaste la contraseña?" en la pantalla de ingreso',
        descripcion:
          'Hasta ahora, quien se olvidaba la contraseña (y no entraba con Google) no tenía cómo volver a su cuenta. Ahora, desde Ingresar, escribís tu email y te llega un enlace para elegir una contraseña nueva. El enlace dura una hora y sirve una sola vez.',
        categoria: 'accesibilidad',
        comparacion: {
          base: '/novedades/2026-12-15/recuperar-contrasena',
          ...CAPTURA,
          alt: 'La pantalla Ingresar: antes no había forma de recuperar la contraseña; ahora, al lado de "Contraseña", aparece el enlace "¿Te olvidaste la contraseña?".',
        },
        detalles: [
          'Mientras Kodu no tenga el envío de correos configurado, la pantalla lo avisa y la administración puede generar el enlace desde la ficha del docente (pestaña Cuenta) para pasárselo a mano.',
          'Por seguridad, la pantalla responde lo mismo exista o no una cuenta con ese email, y no manda más de un correo por minuto.',
        ],
      },
    ],
  },
  {
    id: 'borrar-regla',
    fecha: '2026-12-15',
    titulo: 'Borrar una regla, sin cartel del navegador',
    resumen: 'En Reglas y contexto, borrar se confirma en el mismo botón, igual que en Mis recursos.',
    pr: 19,
    novedades: [
      {
        id: 'borrar-regla-dos-toques',
        titulo: 'Dos toques en el tacho: el primero pregunta, el segundo borra',
        descripcion:
          'Al borrar una regla propia aparecía el cartel gris del navegador ("¿Borrar la regla…?"), que corta lo que estás haciendo y no se parece al resto de Kodu. Ahora el tacho se pone rojo y dice "¿Borrar?": un segundo toque la borra. Si no lo tocás de nuevo, apretás Escape o tocás en otro lado, vuelve a la normalidad solo.',
        categoria: 'estetica',
      },
    ],
  },
  {
    id: 'copia-con-portada',
    fecha: '2026-12-15',
    titulo: 'Lo que duplicás llega con su portada',
    resumen: 'La copia de un recurso de la galería ya no aparece con una tapa provisoria en Mis recursos.',
    pr: 18,
    novedades: [
      {
        id: 'portada-de-la-copia',
        titulo: 'La copia hereda la portada del original',
        descripcion:
          'Al duplicar un recurso de la galería, la copia llegaba a Mis recursos sin foto, con la tapa provisoria de "Sin portada todavía", aunque el recurso ya estuviera terminado. Ahora trae la misma portada que el original. Si después lo cambiás, el editor te avisa que conviene actualizarla, como con cualquier otro recurso.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/copia-con-portada',
          ...CAPTURA,
          alt: 'Mis recursos con una copia de "La célula animal": antes se veía una tapa verde provisoria con el título; ahora se ve la foto del recurso.',
        },
        detalles: [
          'Los títulos de las tarjetas de la galería ahora son encabezados, así que con un lector de pantalla se puede saltar de un recurso al siguiente.',
        ],
      },
    ],
  },
  {
    id: 'editor-celular',
    fecha: '2026-12-15',
    titulo: 'La barra del recurso, ordenada en el celular',
    resumen: 'El interruptor de publicar ahora dice qué hace, y los botones no se desarman.',
    pr: 17,
    novedades: [
      {
        id: 'barra-recurso-celular',
        titulo: '"Publicar" con su nombre y botones en dos renglones prolijos',
        descripcion:
          'En el celular, el interruptor para publicar en la galería aparecía sin texto, así que no se entendía qué prendía. Y en pantallas angostas "Abrir" quedaba solo en un renglón. Ahora el interruptor dice "Publicar", "Copiar URL" y "Abrir" suben al lado de las pestañas, y portada y publicar quedan juntos abajo. En la computadora se ve igual que antes.',
        categoria: 'accesibilidad',
        comparacion: {
          base: '/novedades/2026-12-15/editor-celular',
          ancho: 390,
          alto: 844,
          alt: 'La pestaña Recurso del editor en un celular: antes el interruptor no tenía texto; ahora dice "Publicar" y los botones quedan ordenados en dos renglones.',
        },
        detalles: ['Los lectores de pantalla ahora anuncian el interruptor como "Publicar" también en el celular.'],
      },
    ],
  },
  {
    id: 'chat-recurso-existente',
    fecha: '2026-12-15',
    titulo: 'Al duplicar un recurso, Kodu te sugiere cambios',
    resumen: 'La conversación vacía de un recurso que ya existe propone ajustes, no empezar otro de cero.',
    pr: 16,
    novedades: [
      {
        id: 'chat-ajustes-sugeridos',
        titulo: '"¿Qué le cambiamos?" en lugar de "¿Qué vas a dar hoy?"',
        descripcion:
          'Cuando duplicabas un recurso de la galería (o abrías un chat nuevo), el chat te ofrecía armar un quiz, un simulador o tarjetas, como si no hubiera nada, y eso pisaba lo que ya tenías. Ahora, si el recurso ya tiene contenido, Kodu propone cambios sobre él: adaptarlo a otro grado, sumar una actividad de cierre o hacerlo más legible en el proyector. Al tocar una sugerencia, el pedido se escribe en el cuadro para que lo completes o lo mandes.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/chat-recurso-existente',
          ...CAPTURA,
          alt: 'El editor de una copia de "La célula animal": antes el chat decía "¿Qué vas a dar hoy?" con ideas para crear otro recurso; ahora dice "¿Qué le cambiamos?" con tres ajustes, y uno ya está escrito en el cuadro de texto.',
        },
      },
    ],
  },
  {
    id: 'uso-admin-prolijo',
    fecha: '2026-12-15',
    titulo: 'Botones de verdad en Uso y Métricas',
    resumen: 'Para quien administra Kodu: "Ver" y las descargas ya no parecen texto suelto.',
    pr: 15,
    novedades: [
      {
        id: 'uso-admin',
        titulo: 'Descargas con forma de botón y modos con su nombre',
        descripcion:
          'En "Uso" y "Métricas" del panel, los botones "Ver", "Descargar JSON" y "Descargar CSV" usaban un estilo que no existía y se veían como texto plano. Ahora son botones como los del resto del panel. También el modo de generación aparece con su nombre ("Automático") en lugar de la clave interna sin tilde.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/uso-admin',
          ...CAPTURA,
          alt: 'La página Uso del panel: antes "Ver" y las descargas eran texto suelto y el modo decía "automatico"; ahora son botones con borde y el modo dice "Automático".',
        },
        detalles: ['Los importes de las tablas ya no se parten en dos renglones ("US$" arriba y "0,00" abajo).'],
      },
    ],
  },
  {
    id: 'pagina-no-encontrada',
    fecha: '2026-12-15',
    titulo: 'Una página propia cuando algo no existe',
    resumen: 'Un enlace roto ya no te deja en una pantalla en inglés y sin salida.',
    pr: 14,
    novedades: [
      {
        id: 'pagina-404',
        titulo: '"No encontramos esta página", con la barra y dos salidas',
        descripcion:
          'Si escribías mal una dirección o abrías un recurso que se borró, aparecía la pantalla genérica del sistema, en inglés y sin forma de volver. Ahora se ve una página de Kodu que explica qué pudo pasar y te lleva a Mis recursos (o al inicio, si no ingresaste) o a la galería.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/pagina-404',
          ...CAPTURA,
          alt: 'Una dirección que no existe: antes, la pantalla genérica "404: Not found" en inglés; ahora, una página de Kodu con la barra, una ilustración, el título "No encontramos esta página" y los botones "Ir al inicio" y "Explorar la galería".',
        },
        detalles: [
          'El enlace público de un recurso borrado también muestra esta página, en vez de un texto suelto sin estilos.',
          'En "Mi organización", abrir una sede ajena muestra la misma página en lugar de un mensaje técnico.',
          'Si algo falla del lado del servidor, hay una pantalla equivalente que pide probar de nuevo en unos minutos.',
        ],
      },
    ],
  },
  {
    id: 'deslizador-oscuro',
    fecha: '2026-12-15',
    titulo: 'El calculador de precios, prolijo en modo oscuro',
    resumen: 'El deslizador de alumnos ya no tiene una barra blanca que encandila.',
    pr: 13,
    novedades: [
      {
        id: 'deslizador-alumnos',
        titulo: 'Deslizador propio, con los colores de Kodu',
        descripcion:
          'En modo oscuro, la barra para elegir la cantidad de alumnos en Precios se veía casi blanca. Ahora usa los colores de Kodu en los dos modos: la parte elegida en violeta y el resto en el tono de las líneas.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/deslizador-oscuro',
          ...CAPTURA,
          alt: 'La calculadora de Precios en modo oscuro: antes la barra del deslizador era blanca; ahora es violeta hasta el valor elegido y gris oscura después.',
        },
      },
    ],
  },
  {
    id: 'elegir-organizacion',
    fecha: '2026-12-15',
    titulo: 'Elegir organización, más claro',
    resumen: 'Para quien administra Kodu: la lista de organizaciones ahora se ve clickeable.',
    pr: 12,
    novedades: [
      {
        id: 'lista-organizaciones',
        titulo: 'Cada organización es una fila con su tipo y una flecha',
        descripcion:
          'En "Mi organización", el administrador general veía una lista de nombres sueltos que no parecían botones, y un enlace "Elegir otra organización" que no tenía sentido antes de elegir una. Ahora cada organización es una fila entera clickeable que dice si es un colegio o una red (con cuántas sedes), y el enlace sólo aparece después de elegir.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/elegir-organizacion',
          ...CAPTURA,
          alt: 'La página Mi organización: antes, una lista de nombres sueltos; ahora, filas con el nombre, el tipo "Colegio" y una flecha.',
        },
      },
    ],
  },
  {
    id: 'precios-celular',
    fecha: '2026-12-15',
    titulo: 'Precios más prolijos en el celular',
    resumen: 'El selector entre pago mensual y ciclo lectivo entra en una sola línea.',
    pr: 11,
    novedades: [
      {
        id: 'selector-intervalo',
        titulo: '"Mensual / Ciclo lectivo" sin renglones partidos',
        descripcion:
          'En pantallas chicas, el botón "Ciclo lectivo" y su etiqueta "Pagás 10 meses, usás 12" se partían en cuatro renglones. Ahora el selector entra en una línea y, en el celular, la etiqueta dice "2 meses gratis".',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/precios-celular',
          ancho: 750,
          alto: 1000,
          alt: 'La página de precios en un celular: antes, el botón "Ciclo lectivo" y su etiqueta ocupaban cuatro renglones; ahora "Mensual", "Ciclo lectivo" y "2 meses gratis" entran en una línea.',
        },
      },
    ],
  },
  {
    id: 'saldo-claro',
    fecha: '2026-12-15',
    titulo: 'Mi plan explica de qué está hecho tu saldo',
    resumen: 'La barra de créditos ya no aparece llena cuando no corresponde.',
    pr: 10,
    novedades: [
      {
        id: 'saldo-del-mes',
        titulo: 'Créditos del mes y créditos que no vencen, por separado',
        descripcion:
          'Una cuenta nueva tiene 100 créditos de bienvenida y 50 del mes, pero "Mi plan" mostraba la barra llena y decía "de 50 créditos de este mes". Ahora la barra mide sólo lo que queda de los créditos del mes ("28 de 50 créditos del mes") y aparte dice cuántos son extra y no vencen.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/saldo-del-mes',
          ...CAPTURA,
          alt: 'Mi plan con 128 créditos: antes la barra estaba llena y decía "de 50 créditos de este mes"; ahora va por la mitad y dice "28 de 50 créditos del mes · 100 extra que no vencen".',
        },
      },
    ],
  },
  {
    id: 'error-una-vez',
    fecha: '2026-12-15',
    titulo: 'Un pedido fallido se avisa una sola vez',
    resumen: 'Menos ruido en el chat cuando la IA no puede contestar.',
    pr: 9,
    novedades: [
      {
        id: 'error-sin-repetir',
        titulo: 'El recuadro rojo ya no repite el mensaje del chat',
        descripcion:
          'Cuando un pedido fallaba, el mismo texto aparecía dos veces: como respuesta en el chat y en el recuadro rojo de abajo. Ahora la explicación queda en el chat y el recuadro sólo dice que el pedido no se completó, con el botón para reintentar.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/error-una-vez',
          ...CAPTURA,
          alt: 'El chat después de un pedido fallido: antes el recuadro rojo repetía "La IA no respondió…"; ahora dice "El pedido no se completó." con el botón Reintentar.',
        },
      },
    ],
  },
  {
    id: 'creditos-legibles',
    fecha: '2026-12-15',
    titulo: 'Créditos más fáciles de leer',
    resumen: 'Los números grandes de créditos ahora llevan punto de miles.',
    pr: 8,
    novedades: [
      {
        id: 'creditos-miles',
        titulo: '"1.678 créditos" en lugar de "1678 créditos"',
        descripcion:
          'El saldo de la barra de arriba, "Mi plan", los movimientos y la página de precios mostraban los créditos sin separador de miles. Ahora se escriben como cualquier número en Argentina: 1.678, 2.500.',
        categoria: 'accesibilidad',
        comparacion: {
          base: '/novedades/2026-12-15/creditos-miles',
          ...CAPTURA,
          alt: 'La página Mi plan: antes el saldo decía 1678 créditos y un movimiento +1500; ahora dice 1.678 créditos y +1.500.',
        },
      },
    ],
  },
  {
    id: 'portadas-provisorias',
    fecha: '2026-12-15',
    titulo: 'Tapas para los recursos sin portada',
    resumen: 'La galería y Mis recursos ya no se llenan de cajas grises.',
    pr: 7,
    novedades: [
      {
        id: 'tapa-provisoria',
        titulo: 'Una tapa con el título y el color de la materia',
        descripcion:
          'Los recursos que todavía no tienen captura mostraban un recuadro gris que decía "Sin captura". Ahora muestran una tapa provisoria con el título del recurso, la materia y un color propio de cada materia, así se reconocen de un vistazo. Cuando el recurso tiene portada, se sigue viendo la captura de siempre.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/portadas-provisorias',
          ...CAPTURA,
          alt: 'La sección "De la comunidad" de la galería: antes, cuatro recuadros grises con el texto "Sin captura"; ahora, cuatro tapas de colores con la materia y el título de cada recurso.',
        },
        detalles: ['Si el recurso no tiene materia, el color sale del título y es siempre el mismo para ese recurso.'],
      },
    ],
  },
  {
    id: 'editor-por-dentro',
    fecha: '2026-12-15',
    titulo: 'El chat del editor, más ordenado por dentro',
    resumen: 'Un cambio que no se ve, pero hace que los próximos arreglos del chat sean más rápidos y seguros.',
    pr: 6,
    novedades: [
      {
        id: 'turno-del-chat',
        titulo: 'Cómo se arma cada respuesta del chat, separado y con pruebas',
        descripcion:
          'La parte del editor que va armando la respuesta de la IA (el texto, la vista previa mientras escribe, las versiones y el cierre del turno) quedó en una pieza aparte, con pruebas propias. El editor funciona igual que antes.',
        categoria: 'rendimiento',
        detalles: [
          'Se sacaron restos del viejo selector de motor que ya no se usaban.',
          'Las pruebas automáticas del Taller de ideas ya no dejan cambiado el motor predeterminado.',
        ],
      },
    ],
  },
  {
    id: 'errores-claros',
    fecha: '2026-12-15',
    titulo: 'Errores del chat que se entienden',
    resumen: 'Cuando la IA no puede contestar, Kodu lo dice en criollo y sin nombres técnicos.',
    pr: 5,
    novedades: [
      {
        id: 'errores-chat',
        titulo: 'Sin nombres de motores ni errores técnicos en el chat',
        descripcion:
          'Si la IA no respondía, el chat mostraba cosas como "El servidor no tiene configurada la clave de MiniMax M3" o el error crudo del proveedor. Ahora dice qué pasó y qué hacer: probar de nuevo en unos minutos o avisar a la administración. El detalle técnico queda en los registros del administrador.',
        categoria: 'editor',
        comparacion: {
          base: '/novedades/2026-12-15/errores-chat',
          ...CAPTURA,
          alt: 'El chat del editor después de un pedido que falló: antes decía que el servidor no tenía la clave de MiniMax M3; ahora dice que la IA no respondió y que se pruebe de nuevo en unos minutos.',
        },
        detalles: [
          'Los avisos mientras espera ("Kodu está con mucha demanda. Reintentando…") tampoco nombran motores.',
          'Los mensajes de pedido demasiado largo y de tope de uso ya no piden "cambiar el modelo", algo que el docente no puede hacer.',
          'Se sacó el botón "Probar con…" otro motor, que ya no hacía nada.',
        ],
      },
      {
        id: 'admin-celular',
        titulo: 'El panel de administración ya no se corre de costado en el celular',
        descripcion:
          'Una tabla invisible, pensada para lectores de pantalla, hacía que el inicio del panel de administración se pudiera arrastrar de costado en pantallas chicas.',
        categoria: 'accesibilidad',
      },
    ],
  },
  {
    id: 'publicar-y-confeti',
    fecha: '2026-12-15',
    titulo: 'Publicar sin trabas y confeti en cualquier red',
    resumen: 'Arreglos chicos que se notan al abrir un recurso y al usarlo en clase.',
    pr: 4,
    novedades: [
      {
        id: 'publicar-habilitado',
        titulo: '"Publicar" y "Guardar portada" listos al abrir un recurso',
        descripcion:
          'Al abrir un recurso que ya existía, los botones "Publicar" y "Guardar portada" quedaban deshabilitados hasta hacer algún cambio. Ahora se pueden usar enseguida.',
        categoria: 'editor',
      },
      {
        id: 'confeti-espejo',
        titulo: 'El confeti aparece aunque la red bloquee los CDN',
        descripcion:
          'Los recursos que festejan con confeti ahora cargan esa librería desde Kodu, así que funciona también en redes escolares que bloquean jsdelivr.',
        categoria: 'editor',
      },
      {
        id: 'aviso-captura',
        titulo: 'Aviso al instante si no se puede sacar la portada',
        descripcion:
          'Si la captura de la portada no se puede tomar, el aviso aparece enseguida en lugar de después de 8 segundos de espera.',
        categoria: 'editor',
      },
      {
        id: 'sin-aviso-motor',
        titulo: 'Menos avisos que confunden en el editor',
        descripcion:
          'Ya no aparece el aviso "Cambiamos el motor de este proyecto…", que hablaba de algo que el docente no elige ni ve. Si Kodu necesita cambiar de motor, lo hace en silencio.',
        categoria: 'editor',
      },
    ],
  },
  {
    id: 'editor-sin-cdn',
    fecha: '2026-12-15',
    titulo: 'El editor funciona aunque la red bloquee los CDN',
    resumen:
      'Pensado para las redes escolares, que suelen filtrar los dominios de los CDN. Por debajo, el Taller quedó más ordenado.',
    pr: 2,
    novedades: [
      {
        id: 'vista-previa-espejo',
        titulo: 'Vista previa y autoprueba desde el espejo propio de Kodu',
        descripcion:
          'La vista previa del Taller y la autoprueba ahora cargan Tailwind, los íconos y el resto de las librerías desde Kodu, igual que la página pública del recurso. Antes, en una red que bloqueaba esos dominios, la autoprueba creía que el recurso estaba roto y pedía hasta dos correcciones por turno.',
        categoria: 'editor',
        detalles: [
          'Menos créditos gastados en correcciones que no podían arreglar nada.',
          'El HTML del turno ya no queda pisado por una corrección inútil.',
        ],
      },
      {
        id: 'taller-ordenado',
        titulo: 'El código del Taller, en partes más chicas',
        descripcion:
          'El editor pasó de 1.800 a 1.180 líneas: el verificador, la autoprueba y el cierre de cada turno viven en archivos propios. No cambia nada de lo que ve el docente, pero los próximos cambios van a ser más rápidos y seguros.',
        categoria: 'rendimiento',
      },
    ],
  },
  {
    id: 'estetica-y-galeria',
    fecha: '2026-12-15',
    titulo: 'Una sola estética en toda la app',
    resumen:
      'La app adentro ahora se ve como la portada: misma tipografía, mismos encabezados y estados vacíos que invitan a arrancar. Además, la galería suma filtros y todo se lee mejor.',
    pr: 1,
    novedades: [
      {
        id: 'reglas',
        titulo: 'Reglas en tarjetas, con interruptor',
        descripcion:
          'Cada regla se lee entera, se prende y se apaga con un interruptor y se edita en el lugar. Si todavía no tenés reglas propias, Kodu te sugiere algunas para empezar.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/reglas',
          ...CAPTURA,
          alt: 'Página de Reglas y contexto: antes con un formulario largo y casillas, después con tarjetas e interruptores.',
        },
      },
      {
        id: 'encabezados',
        titulo: 'El mismo encabezado en todas las páginas',
        descripcion:
          'Mis recursos, Taller, Galería, Reglas, Mi plan y Mi organización usan un solo estilo de título: rótulo azul, titular en Archivo Black y una bajada corta. Antes había tres tamaños y dos tipografías distintas.',
        categoria: 'estetica',
      },
      {
        id: 'estado-vacio',
        titulo: 'Pantallas vacías que ayudan a arrancar',
        descripcion:
          'Cuando todavía no hay nada, en lugar de un texto suelto aparece una ilustración, un botón para ir al Taller y los ejemplos de Kodu para duplicar.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/mis-recursos-vacio',
          ...CAPTURA,
          alt: 'Mis recursos sin recursos: antes un recuadro con texto, después una ilustración con un botón y ejemplos.',
        },
      },
      {
        id: 'galeria-filtros',
        titulo: 'Filtros por materia y nivel en la galería',
        descripcion:
          'Al crear un recurso se puede indicar la materia y el nivel, y la galería los usa para filtrar. Los recursos que ya estaban publicados aparecen en "Todas" hasta que su docente los clasifique.',
        categoria: 'galeria',
        comparacion: {
          base: '/novedades/2026-12-15/galeria',
          ...CAPTURA,
          alt: 'Galería: después aparecen botones para filtrar por materia y por nivel debajo del título.',
        },
      },
      {
        id: 'modo-oscuro',
        titulo: 'El logo se ve en modo oscuro',
        descripcion:
          'En oscuro el logo pasa a un tono tiza que se distingue del fondo. También se arreglaron los avisos rojos y ámbar, que casi no se leían.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/modo-oscuro',
          ...CAPTURA,
          alt: 'Taller de ideas en modo oscuro: antes el logo azul casi no se ve, después el logo es claro.',
        },
      },
      {
        id: 'portada',
        titulo: 'La portada usa la misma barra que el resto del sitio',
        descripcion:
          'Pasar de la portada a la galería ya no cambia el menú de lugar. La barra suma atajos a "Cómo funciona" e "Instituciones" y en el celular ya no se desborda.',
        categoria: 'estetica',
        comparacion: {
          base: '/novedades/2026-12-15/portada',
          ...CAPTURA,
          alt: 'Parte de arriba de la portada, con la barra de navegación antes y después.',
        },
      },
      {
        id: 'contraste',
        titulo: 'Mejor contraste y etiquetas para lectores de pantalla',
        descripcion:
          'Revisamos Mis recursos, Reglas, Taller, Galería, Mi plan y Precios con un verificador automático de accesibilidad, en claro y en oscuro: de 26 problemas de contraste y etiquetas pasamos a cero.',
        categoria: 'accesibilidad',
        detalles: ['Los textos más chicos de la portada pasaron de 8–9 px a 10–11 px.'],
      },
      {
        id: 'barra-rapida',
        titulo: 'Las páginas cargan un poco más rápido',
        descripcion:
          'Los datos de la barra de arriba (créditos, plan, organización) se consultan en paralelo en lugar de uno detrás de otro.',
        categoria: 'rendimiento',
      },
    ],
  },
];

/** "15 de diciembre de 2026", sin depender de la zona horaria del servidor. */
export function fechaLarga(fecha: string): string {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia)).toLocaleDateString('es-AR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
