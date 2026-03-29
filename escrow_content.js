// Content Script Exclusivo para Validación de Escrow (Trade Hold)
// Se inyecta en la página Angular y escucha peticiones de verificación.

window.addEventListener("message", (event) => {
    // Solo escuchamos mensajes de nuestra Web
    if (event.source !== window) return;

    if (event.data.type && event.data.type === "P2P_MARKET_CHECK_ESCROW") {
        console.log("[Escrow Content] 🔍 Solicitud de verificación de Escrow recibida.");

        // Pasamos el mensaje al Background Script de forma invisible
        chrome.runtime.sendMessage({
            action: "check_escrow_status"
        }, (response) => {
            // Recibimos la respuesta del Background y la devolvemos a Angular
            if (chrome.runtime.lastError) {
                console.error("[Escrow Content] Error de comunicación:", chrome.runtime.lastError);
                window.postMessage({
                    type: "P2P_MARKET_ESCROW_RESULT",
                    success: false,
                    hasEscrow: false,
                    daysHeld: 0,
                    message: "La extensión P2P Market no pudo conectarse. ¿Está habilitada?"
                }, "*");
            } else {
                console.log("[Escrow Content] ✅ Respuesta de Background:", response);
                window.postMessage({
                    type: "P2P_MARKET_ESCROW_RESULT",
                    success: response.success,
                    hasEscrow: response.hasEscrow,
                    daysHeld: response.daysHeld,
                    message: response.message
                }, "*");
            }
        });
    }
});

console.log("[Escrow Content] 🛡️ Módulo de verificación de Escrow inyectado correctamente.");
