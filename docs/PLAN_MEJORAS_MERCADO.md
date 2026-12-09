# Radar Técnico: lectura de mercado y control de producto

## Criterio de producto

El primer uso tiene que responder **qué se está moviendo, qué indicadores coinciden y qué tendría que cambiar para replantear la lectura**. No se presenta como un predictor, una mesa de ejecución o un sistema de gestión de clientes. No se incorporan fuentes pagas ni cambios de acceso en este ciclo.

## Intervenciones de este ciclo

| Área publicada | Comportamiento que se conserva o mejora | Control |
| --- | --- | --- |
| Mercado y regiones | Pulso en rueda, 5 y 21 ruedas; evidencia y lectura condicional separadas. S&P 500 y Nasdaq deben compartir las fechas. El usuario mantiene el mapa y el detalle regional, con la marca original. | Casos de dato incompleto, antiguo, divergencia, cautela y evidencia coincidente. |
| Mercado argentino | Merval en pesos con respaldo de cierres BYMA/IAMC. La conversión a MEP es una referencia, no el índice oficial: exige dólar histórico de la misma fecha y no usa el MEP de hoy para cierres anteriores. Riesgo país por separado, con fecha. Los semáforos sin base suficiente no se llaman neutros. | Cierre fijo y MEP en +10%, fechas omitidas y fuentes con datos vencidos. |
| Oportunidades | Navegación, filtros por clase y ficha. Se distingue un candidato ordenado por criterio técnico de una recomendación. | Navegación y selección de filtro; ir de mercados a una ficha. |
| Escáner | Se conservan universos, filtros y temporalidades. | Pipeline de BTC, SPY, GGAL y AAPL CEDEAR; no valida éxito económico de una estrategia. |
| Renta fija | Se mantienen familias, moneda y horizonte. Curva de soberanos como referencia de cierre informada, no como cotización operable. | Cotizaciones e históricos cuando la fuente los provee; fecha y moneda visibles en la curva. |
| Análisis y seguimiento | Se conservan temporalidades, gráficos, fuentes y exportación. Un dato sin validar no activa alertas de salida ni se registra como precio actual de la cartera. No se ofrece 24 h si el monitor solo corre con el sitio abierto. | Verificación de fuente fallida y transición a dato de referencia, controles de gráfico y seguimiento. |
| Cartera, riesgo, rendimiento | Benchmark con moneda nativa (incluido Merval ARS), comisiones en el cálculo básico y sin sustitución de FX histórico por el cambio de hoy. Ante una serie crítica incompleta, se retira el resultado no verificable. | Prueba sintética reproducida de Merval y comisiones. La auditoría completa de flujos, eventos corporativos y benchmarks mixtos queda pendiente. |
| Historial y herramientas | Se preservan controles de historial, exportación y respaldo. Las herramientas secundarias no compiten con la lectura de portada. | Prueba de vistas, diálogo de fuentes, exportación y recuperación de datos con respaldo. |

Radar puede verificar y explicar series, no anticipar eventos. Para evaluar un módulo de agenda o noticias se requiere una primera fuente atribuible (calendario oficial y hora local) y no inferir causalidad desde la cotización.

## Siguiente punto de control

1. Comprobar que el tablero comunique bien una rueda abierta, una rueda cerrada y un día con datos de distinta fecha.
2. Revisar ciclos de renta fija por instrumento y proveedor, sin publicar cálculos incomparables como equivalentes.
3. Mantener separada la certificación de datos en producción, la prueba del flujo de usuario y la validación financiera independiente. La presencia de una pantalla no prueba el cálculo ni la adecuación para recomendar una operación.
