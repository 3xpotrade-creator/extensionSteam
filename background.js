// Importar la lógica independiente del comprador
try { importScripts("buyer_background.js"); } catch (e) { console.error(e); }

// Importar la lógica de verificación de Escrow (Trade Hold)
try { importScripts("escrow_background.js"); } catch (e) { console.error(e); }

const activeOffers = new Set();

// Background Service Worker
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "send_steam_offer") {
        const orderId = request.payload.orderId;

        // Bloqueo de duplicados en la extensión
        if (activeOffers.has(orderId)) {
            console.warn(`[Background] Ya se está procesando la orden #${orderId}. Ignorando duplicado.`);
            sendResponse({ success: false, message: "Ya hay un proceso de envío en curso para esta orden." });
            return;
        }

        activeOffers.add(orderId);
        console.log("[Background] Solicitud de envío recibida:", request.payload);

        handleSteamOffer(request.payload)
            .then(result => {
                activeOffers.delete(orderId);
                sendResponse(result);
            })
            .catch(err => {
                activeOffers.delete(orderId);
                sendResponse({ success: false, message: err.message });
            });

        return true;
    }
});

const RULE_ID = 1;

async function handleSteamOffer(payload) {
    try {
        console.log("[Background] Ejecutando envío 100% invisible por API...");

        // 1. Obtener el SessionID
        const sessionCookie = await chrome.cookies.get({ url: 'https://steamcommunity.com', name: 'sessionid' });
        if (!sessionCookie) throw new Error("No estás logueado en Steam (Falta cookie sessionid).");

        // 2. Configurar Reglas Dinámicas para falsificar Referer y Origin (Elude el Error 403)
        await chrome.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: [RULE_ID],
            addRules: [{
                id: RULE_ID,
                priority: 1,
                action: {
                    type: "modifyHeaders",
                    requestHeaders: [
                        { header: "Referer", operation: "set", value: payload.buyerTradeUrl },
                        { header: "Origin", operation: "set", value: "https://steamcommunity.com" }
                    ]
                },
                condition: {
                    urlFilter: "steamcommunity.com/tradeoffer/new/send",
                    resourceTypes: ["xmlhttprequest"]
                }
            }]
        });

        // 3. Preparar datos
        const partnerAccountId = payload.buyerSteamId; // AccountID32 Ej: 137872870
        // Steam requiere SteamID64 para el POST = AccountID32 + Mágico
        const partnerSteamId64 = (BigInt(partnerAccountId) + BigInt('76561197960265728')).toString();

        const urlObj = new URL(payload.buyerTradeUrl);
        const token = urlObj.searchParams.get('token');

        if (!token) throw new Error("URL de trade inválida, token ausente.");

        const jsonTradeOffer = {
            newversion: true,
            version: 4,
            me: {
                assets: [{
                    appid: payload.appId || 570,
                    contextid: (payload.contextId || 2).toString(),
                    amount: 1,
                    assetid: payload.assetId.toString()
                }],
                currency: [],
                ready: false
            },
            them: {
                assets: [],
                currency: [],
                ready: false
            }
        };

        const formData = new URLSearchParams();
        formData.append("sessionid", sessionCookie.value);
        formData.append("serverid", "1");
        formData.append("partner", partnerSteamId64); // STEAMID64
        formData.append("tradeoffermessage", "Item P2P Market - Orden: " + (payload.orderId || ''));
        formData.append("json_tradeoffer", JSON.stringify(jsonTradeOffer));
        formData.append("captcha", "");
        formData.append("trade_offer_create_params", JSON.stringify({ trade_offer_access_token: token }));

        // 4. Enviar Petición HTTP Directa (Sin Pestañas)
        const response = await fetch("https://steamcommunity.com/tradeoffer/new/send", {
            method: "POST",
            credentials: "include", // Envía Cookies de Steam
            headers: {
                "Accept": "application/json, text/javascript, */*; q=0.01",
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "X-Requested-With": "XMLHttpRequest" // 👈 ESTA ERA LA CLAVE QUESteam BLOQUEABA EN EL INTENTO 1 (CSRF)
            },
            body: formData
        });

        if (!response.ok) {
            let errText = await response.text();
            throw new Error(`Steam HTTP ${response.status}. Detalle: ${errText || 'Ninguno'}`);
        }

        const responseData = await response.json();

        // Limpiar la regla de modificación de headers
        await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [RULE_ID] });

        if (responseData && responseData.tradeofferid) {
            return {
                success: true,
                message: `¡Oferta #${responseData.tradeofferid} enviada de forma invisible! Solo tienes que aceptarla en tu Celular.`,
                tradeOfferId: responseData.tradeofferid
            };
        } else {
            return { success: false, message: responseData?.strError || "Error desconocido al procesar la oferta en Steam." };
        }
    } catch (error) {
        // Limpiar la regla en caso de error
        try { await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [RULE_ID] }); } catch (e) { }
        console.error("[Background] Error:", error);
        return { success: false, message: error.message };
    }
}
