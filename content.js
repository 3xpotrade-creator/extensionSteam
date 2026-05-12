let isProcessing = false;

// Escucha mensajes que provienen de la página web (Angular)
window.addEventListener("message", (event) => {
    // Verificamos que el origen sea nuestra app web
    if (event.source !== window || !event.data || event.data.type !== "P2P_MARKET_SEND_OFFER") {
        return;
    }

    if (isProcessing) {
        console.warn("[P2P Market Ext] Ya se está procesando una oferta. Ignorando solicitud duplicada.");
        return;
    }

    isProcessing = true;
    console.log("[P2P Market Ext] Mensaje recibido de Angular:", event.data.payload);

    // Reenviamos el trabajo pesado al background script de la extensión
    chrome.runtime.sendMessage({
        action: "send_steam_offer",
        payload: event.data.payload
    }, (response) => {
        isProcessing = false;
        window.postMessage({
            type: "P2P_MARKET_OFFER_RESULT",
            success: response?.success,
            message: response?.message,
            tradeOfferId: response?.tradeOfferId,
            orderId: event.data.payload.orderId
        }, "*");
    });
});

console.log("[P2P Market Ext] Content script inyectado correctamente en P2P Market.");
