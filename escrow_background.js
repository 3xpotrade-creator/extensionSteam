// Lógica de Background para Verificación de Escrow (Trade Hold)
// Hace un fetch silencioso a Steam para leer el estado de retención del usuario logueado.

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "check_escrow_status") {
        console.log("[Escrow Background] 🔍 Verificando estado de Escrow en Steam...");

        checkEscrowStatus()
            .then(result => sendResponse(result))
            .catch(err => sendResponse({
                success: false,
                hasEscrow: false,
                daysHeld: 0,
                message: err.message
            }));

        return true; // Mantener canal abierto para respuesta asíncrona
    }
});

async function checkEscrowStatus() {
    try {
        // 1. Verificar que el usuario esté logueado en Steam
        const sessionCookie = await chrome.cookies.get({
            url: 'https://steamcommunity.com',
            name: 'sessionid'
        });

        if (!sessionCookie) {
            return {
                success: false,
                hasEscrow: false,
                daysHeld: 0,
                message: "No estás logueado en Steam. Inicia sesión en steamcommunity.com primero."
            };
        }

        // 2. Hacer fetch silencioso a la página de trade offers de Steam
        //    Steam inyecta variables JS internas con info de escrow del usuario logueado
        const response = await fetch("https://steamcommunity.com/my/tradeoffers/", {
            method: "GET",
            credentials: "include", // Envía las cookies de Steam automáticamente
            headers: {
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            }
        });

        if (!response.ok) {
            throw new Error(`Steam respondió con HTTP ${response.status}`);
        }

        const html = await response.text();

        // 3. Buscar las variables internas de Steam en el HTML
        //    Steam inyecta: g_daysMyEscrow, g_daysTheirEscrow, g_bCanTrade, etc.
        //    También podemos buscar mensajes de advertencia de Trade Hold

        let daysHeld = 0;
        let hasEscrow = false;

        // Método 1: Buscar la variable g_daysMyEscrow
        const escrowMatch = html.match(/g_daysMyEscrow\s*=\s*(\d+)/);
        if (escrowMatch) {
            daysHeld = parseInt(escrowMatch[1], 10);
            hasEscrow = daysHeld > 0;
            console.log(`[Escrow Background] g_daysMyEscrow = ${daysHeld}`);
        }

        // Método 2: Buscar indicadores de Trade Hold en el HTML
        if (!escrowMatch) {
            // Buscar textos de advertencia que Steam muestra cuando hay retención
            const holdIndicators = [
                /trade\s*hold/i,
                /escrow/i,
                /items\s*will\s*be\s*held/i,
                /day\s*trade\s*hold/i,
                /retenci[oó]n/i
            ];

            for (const pattern of holdIndicators) {
                if (pattern.test(html)) {
                    // Intentar extraer los días del contexto
                    const daysPattern = /(\d+)\s*(?:day|d[ií]a)/i;
                    const daysMatch = html.match(daysPattern);
                    if (daysMatch) {
                        daysHeld = parseInt(daysMatch[1], 10);
                        if (daysHeld >= 7) { // Solo nos preocupan retenciones de 7+ días
                            hasEscrow = true;
                            break;
                        }
                    }
                }
            }
        }

        // Método 3: Verificar si el usuario puede tradear sin restricciones
        const canTradeMatch = html.match(/g_bCanTrade\s*=\s*(true|false)/);
        if (canTradeMatch && canTradeMatch[1] === 'false') {
            hasEscrow = true;
            if (daysHeld === 0) daysHeld = 15; // Asumir 15 días si no pudimos leer el número exacto
        }

        // 4. Construir respuesta
        if (hasEscrow) {
            console.log(`[Escrow Background] 🚨 ¡ESCROW DETECTADO! ${daysHeld} días de retención.`);
            return {
                success: true,
                hasEscrow: true,
                daysHeld: daysHeld,
                message: `Tu cuenta tiene una retención de intercambio de ${daysHeld} días. Activa el Autenticador Móvil de Steam Guard y espera al menos 7 días para poder vender o comprar ítems.`
            };
        } else {
            console.log("[Escrow Background] ✅ Sin retención detectada. Usuario limpio.");
            return {
                success: true,
                hasEscrow: false,
                daysHeld: 0,
                message: "Todo correcto. No tienes ninguna retención de ítems."
            };
        }

    } catch (error) {
        console.error("[Escrow Background] ❌ Error al verificar escrow:", error);
        return {
            success: false,
            hasEscrow: false,
            daysHeld: 0,
            message: `Error al verificar tu estado de Steam: ${error.message}`
        };
    }
}
