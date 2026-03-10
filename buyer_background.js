// Lógica Exclusiva para la Aceptación Automática del Comprador
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "accept_steam_offer") {
        console.log("[Buyer Background] Solicitud de aceptación recibida:", request.payload);

        handleAcceptOffer(request.payload)
            .then(result => sendResponse(result))
            .catch(err => sendResponse({ success: false, message: err.message }));

        return true;
    }
});

const ACCEPT_RULE_ID = 2; // Rule ID diferente al del sender

async function handleAcceptOffer(payload) {
    try {
        console.log("[Buyer Background] Ejecutando aceptación 100% invisible por API...");
        const tradeofferid = payload.tradeOfferId;
        const partnerSteamId = payload.partnerSteamId; // ID del vendedor

        if (!tradeofferid || !partnerSteamId) {
            throw new Error("Faltan datos de la oferta a aceptar.");
        }

        // 1. Obtener el SessionID
        const sessionCookie = await chrome.cookies.get({ url: 'https://steamcommunity.com', name: 'sessionid' });
        if (!sessionCookie) throw new Error("No estás logueado en Steam (Falta cookie sessionid).");

        // 2. Configurar Reglas Dinámicas para falsificar Referer y Origin (Elude el Error 403)
        const acceptUrl = `https://steamcommunity.com/tradeoffer/${tradeofferid}/accept`;
        const refererUrl = `https://steamcommunity.com/tradeoffer/${tradeofferid}/`;

        await chrome.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: [ACCEPT_RULE_ID],
            addRules: [{
                id: ACCEPT_RULE_ID,
                priority: 1,
                action: {
                    type: "modifyHeaders",
                    requestHeaders: [
                        { header: "Referer", operation: "set", value: refererUrl },
                        { header: "Origin", operation: "set", value: "https://steamcommunity.com" }
                    ]
                },
                condition: {
                    urlFilter: `steamcommunity.com/tradeoffer/${tradeofferid}/accept`,
                    resourceTypes: ["xmlhttprequest"]
                }
            }]
        });

        // 3. Preparar datos
        const formData = new URLSearchParams();
        formData.append("sessionid", sessionCookie.value);
        formData.append("serverid", "1");
        formData.append("tradeofferid", tradeofferid);
        formData.append("partner", partnerSteamId); // SteamID64 del creador de la oferta
        formData.append("captcha", "");

        // 4. Enviar Petición HTTP Directa (Sin Pestañas)
        const response = await fetch(acceptUrl, {
            method: "POST",
            credentials: "include", // Envía Cookies de Steam
            headers: {
                "Accept": "application/json, text/javascript, */*; q=0.01",
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "X-Requested-With": "XMLHttpRequest" // 👈 CLAVE
            },
            body: formData
        });

        if (!response.ok) {
            let errText = await response.text();
            throw new Error(`Steam HTTP ${response.status}. Detalle: ${errText || 'Ninguno'}`);
        }

        const responseData = await response.json();

        // Limpiar la regla de modificación de headers
        await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [ACCEPT_RULE_ID] });

        // Evaluamos si funcionó. Muchas veces Steam no devuelve objeto tradeofferid al aceptar, solo "tradeid" o error en strError
        if (responseData && !responseData.strError) {
            return { success: true, message: `¡Ítem Aceptado exitosamente! Ya está en tu inventario.` };
        } else {
            return { success: false, message: responseData?.strError || "Error desconocido al aceptar la oferta en Steam." };
        }

    } catch (error) {
        // Limpiar la regla en caso de error
        try { await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [ACCEPT_RULE_ID] }); } catch (e) { }
        console.error("[Buyer Background] Error:", error);
        return { success: false, message: error.message };
    }
}
