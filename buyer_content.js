// Content Script Exclusivo para el Comprador ("Mis Compras")

window.addEventListener("message", (event) => {
    // Solo escuchamos mensajes de nuestra Web
    if (event.source !== window) return;

    if (event.data.type && event.data.type === "P2P_MARKET_ACCEPT_OFFER") {
        console.log("[Buyer Content] Mensaje recibido de Angular para Aceptar Compra:", event.data.payload);

        // Pasamos el mensaje al Script de Fondo (Buyer Background) de forma invisible
        chrome.runtime.sendMessage({
            action: "accept_steam_offer",
            payload: event.data.payload
        }, (response) => {
            // Recibimos la respuesta del Background (Éxito o Error) y la devolvemos a Angular
            if (chrome.runtime.lastError) {
                console.error("[Buyer Content] Error de comunicación:", chrome.runtime.lastError);
                window.postMessage({
                    type: "P2P_MARKET_ACCEPT_RESULT",
                    success: false,
                    message: "La extensión no pudo conectarse. ¿Está habilitada?"
                }, "*");
            } else {
                console.log("[Buyer Content] Respuesta de Background:", response);
                window.postMessage({
                    type: "P2P_MARKET_ACCEPT_RESULT",
                    success: response.success,
                    message: response.message
                }, "*");
            }
        });
    }
});
