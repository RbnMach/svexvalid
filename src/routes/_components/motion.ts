/**
 * Devuelve true cuando el usuario solicitó reducir movimiento en el SO o navegador.
 * Permite que las animaciones de animejs salten al estado final limpio sin bloquear visibilidad.
 */
export function prefersReducedMotion(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
