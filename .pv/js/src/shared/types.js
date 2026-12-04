"use strict";
// Contrato compartido entre main, preload y renderer.
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONFIRM_ACTIONS = exports.PET_KINDS = exports.PET_STATES = exports.PET_MODES = exports.PET_XMAS = exports.PET_NECKS = exports.PET_WEARS = exports.PET_HATS = void 0;
/** Prendas de la mascota: id → etiqueta. */
exports.PET_HATS = [['ninguno', 'Sin gorro'], ['santa', '🎅 Gorro de Papá Noel'], ['astas', '🦌 Astas de reno'], ['fiesta', '🎉 Gorro de fiesta'], ['corona', '👑 Corona'], ['copa', '🎩 Sombrero de copa'], ['lazo', '🎀 Lazo'], ['aureola', '😇 Aureola']];
exports.PET_WEARS = [['ninguno', 'Sin ropa'], ['jersey', '🎄 Jersey navideño'], ['capa', '🦸 Capa'], ['chaleco', '🦺 Chaleco'], ['rayas', 'Camiseta de rayas']];
exports.PET_NECKS = [['ninguno', 'Nada'], ['bufanda', '🧣 Bufanda'], ['campana', '🔔 Collar con cascabel'], ['pajarita', '🎀 Pajarita'], ['guirnalda', '✨ Guirnalda']];
/** Conjunto navideño completo de un clic. */
exports.PET_XMAS = { hat: 'santa', wear: 'jersey', neck: 'campana' };
exports.PET_MODES = ['sigue', 'libre', 'quieta'];
/** Qué hace la mascota ahora mismo (se emite con su posición para que los demás la vean igual). */
exports.PET_STATES = ['idle', 'sit', 'sleep', 'eat'];
/** Animales disponibles para crear una mascota. */
exports.PET_KINDS = ['🐱', '🐶', '🐰', '🐥', '🦊', '🐹', '🐭', '🐢', '🐲'];
/** Acciones que siguen pidiendo confirmación antes de ejecutarse (el resto se ejecuta directamente). */
exports.CONFIRM_ACTIONS = ['launch_env'];
