// Lógica de Background para Verificación de Escrow (Trade Hold)
// Hace un fetch silencioso a Steam para leer el estado de retención del usuario logueado.
// Luego llama al Backend para actualizar la "Medalla" IsTradeVerified del usuario.

const API_BASE_URL = 'http://localhost:5005/api'; // 🔧 Desarrollo local
//const API_BASE_URL = 'https://www.ggcausa.com/api'; // 🚀 Producción

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "check_escrow_status") {
        console.log("[Escrow Background] 🔍 Verificando estado de Escrow en Steam...");

        checkEscrowStatus(request.jwtToken, request.expectedSteamId)
            .then(result => sendResponse(result))
            .catch(err => sendResponse({
                success: false,
                hasEscrow: false,
                isTradeBanned: false,
                daysHeld: 0,
                message: err.message
            }));

        return true; // Mantener canal abierto para respuesta asíncrona
    }
});

async function checkEscrowStatus(jwtToken, expectedSteamId) {
    try {
        // 1. Verificar identidad: ¿La cuenta de Steam en el navegador es la misma que la de la web?
        const loginCookie = await chrome.cookies.get({
            url: 'https://steamcommunity.com',
            name: 'steamLoginSecure'
        });

        if (!loginCookie) {
            return {
                success: false,
                hasEscrow: false,
                isTradeBanned: false,
                daysHeld: 0,
                message: "No estás logueado en Steam en este navegador. Inicia sesión en steamcommunity.com con tu cuenta vinculada."
            };
        }

        if (expectedSteamId) {
            // El formato es SteamID64%7C%Token...
            const currentSteamId = loginCookie.value.split('%7C')[0];

            if (currentSteamId !== expectedSteamId) {
                const mismatchError = "La cuenta de Steam en este navegador no coincide con la de tu perfil por lo tanto no podemos verificar si tienes retencion de items o bloqueo de trades y es un paso obligatorio para comprar y vender ve y logueate en steam en otra pestaña con tu cuenta que esta asociada ha esta cuenta de la web y vuelve a loguearte en la web";
                console.error("[Escrow Background] 🚨 Desajuste de cuenta:", currentSteamId, "vs", expectedSteamId);

                // Sincronizar revocación en la DB de inmediato por seguridad
                if (jwtToken) {
                    await syncVerificationStatus(jwtToken, false);
                }

                return {
                    success: false,
                    hasEscrow: true, // Lo tratamos como bloqueado
                    isTradeBanned: false,
                    daysHeld: 0,
                    message: mismatchError
                };
            }
        }

        // 2. Verificar que el usuario esté logueado en Steam (sessionid necesario para el fetch)
        const sessionCookie = await chrome.cookies.get({
            url: 'https://steamcommunity.com',
            name: 'sessionid'
        });

        if (!sessionCookie) {
            return {
                success: false,
                hasEscrow: false,
                isTradeBanned: false,
                daysHeld: 0,
                message: "No se detectó una sesión activa en Steam. Inicia sesión en steamcommunity.com primero."
            };
        }

        // 2. Hacer fetch silencioso a la página de trade offers de Steam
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

        // 🛡️ SEGURIDAD EXTRA: Detectar si estamos en la página de Login
        // Si no está g_steamID en el HTML, es que NO estamos logueados
        if (!html.includes('g_steamID = "') || html.includes('javascript:window.location.href=\'https:\\/\\/steamcommunity.com\\/login')) {
            return {
                success: false,
                hasEscrow: false,
                isTradeBanned: false,
                daysHeld: 0,
                message: "Sesión de Steam expirada. Por favor, inicia sesión de nuevo en steamcommunity.com para completar la verificación."
            };
        }

        // 3. Buscar las variables internas de Steam
        let daysHeld = 0;
        let hasEscrow = false;
        let isTradeBanned = false; // g_bCanTrade = false → Baneo permanente/temporal de trades

        // --- CASO A: Retención temporal (g_daysMyEscrow > 0) ---
        const escrowMatch = html.match(/g_daysMyEscrow\s*=\s*(\d+)/);
        if (escrowMatch) {
            daysHeld = parseInt(escrowMatch[1], 10);
            hasEscrow = daysHeld > 0;
            console.log(`[Escrow Background] g_daysMyEscrow = ${daysHeld}`);
        }

        // Método fallback: Buscar textos de advertencia en el HTML
        if (!escrowMatch) {
            const holdIndicators = [
                /trade\s*hold/i,
                /items\s*will\s*be\s*held/i,
                /day\s*trade\s*hold/i,
            ];

            for (const pattern of holdIndicators) {
                if (pattern.test(html)) {
                    const daysPattern = /(\d+)\s*(?:day|d[ií]a)/i;
                    const daysMatch = html.match(daysPattern);
                    if (daysMatch) {
                        daysHeld = parseInt(daysMatch[1], 10);
                        if (daysHeld >= 1) {
                            hasEscrow = true;
                            break;
                        }
                    }
                }
            }
        }

        // --- CASO B: Bloqueo total de trades (VAC ban, cuenta recuperada, etc.) ---
        const canTradeMatch = html.match(/g_bCanTrade\s*=\s*(true|false)/);
        if (canTradeMatch && canTradeMatch[1] === 'false') {
            isTradeBanned = true;
            hasEscrow = true; // Para efectos prácticos, bloqueamos igual
            if (daysHeld === 0) daysHeld = 15;
            console.log("[Escrow Background] 🚫 g_bCanTrade = false → Trade BLOQUEADO");
        }

        // 4. Informar al Backend y actualizar la medalla IsTradeVerified
        if (jwtToken) {
            await syncVerificationStatus(jwtToken, !hasEscrow);
        }

        // 5. Construir respuesta
        if (hasEscrow) {
            const reason = isTradeBanned
                ? "Tu cuenta de Steam tiene los intercambios bloqueados permanentemente (VAC Ban o cuenta recuperada)."
                : `Tu cuenta tiene una retención de intercambio de ${daysHeld} días. Activa el Autenticador Móvil de Steam Guard y espera 7 días.`;

            console.log(`[Escrow Background] 🚨 BLOQUEADO. isTradeBanned=${isTradeBanned}, daysHeld=${daysHeld}`);
            return {
                success: true,
                hasEscrow: true,
                isTradeBanned: isTradeBanned,
                daysHeld: daysHeld,
                message: reason
            };
        } else {
            console.log("[Escrow Background] ✅ Sin retención detectada. Usuario limpio.");
            return {
                success: true,
                hasEscrow: false,
                isTradeBanned: false,
                daysHeld: 0,
                message: "Todo correcto. No tienes ninguna retención de ítems."
            };
        }

    } catch (error) {
        console.error("[Escrow Background] ❌ Error al verificar escrow:", error);
        return {
            success: false,
            hasEscrow: false,
            isTradeBanned: false,
            daysHeld: 0,
            message: `Error al verificar tu estado de Steam: ${error.message}`
        };
    }
}

/**
 * Sincroniza el resultado del chequeo de escrow con nuestro Backend.
 * Si el usuario está limpio → llama a verify-trade.
 * Si tiene retención o bloqueo → llama a revoke-trade y suspende sus publicaciones.
 */
async function syncVerificationStatus(jwtToken, isClean) {
    const endpoint = isClean ? 'verify-trade' : 'revoke-trade';
    try {
        const res = await fetch(`${API_BASE_URL}/Account/${endpoint}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwtToken}`
            }
        });

        if (res.ok) {
            console.log(`[Escrow Background] ✅ Backend sincronizado: ${endpoint}`);
        } else {
            console.warn(`[Escrow Background] ⚠️ Backend respondió ${res.status} para ${endpoint}`);
        }
    } catch (err) {
        // Silencioso: si el backend falla, la extensión sigue funcionando localmente
        console.warn("[Escrow Background] ⚠️ No se pudo conectar al backend:", err.message);
    }
}
