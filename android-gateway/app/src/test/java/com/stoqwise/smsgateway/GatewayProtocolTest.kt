package com.stoqwise.smsgateway

import com.stoqwise.smsgateway.model.GatewayProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GatewayProtocolTest {

    @Test
    fun parseQrPairingPayload_validJson_returnsServerAndCode() {
        val raw = """{"serverUrl":"https://gateway.stoqwise.com/","pairingCode":"ab12cd34"}"""
        val parsed = GatewayProtocol.parseQrPairingPayload(raw)
        assertNotNull(parsed)
        assertEquals("https://gateway.stoqwise.com", parsed!!.serverUrl)
        assertEquals("AB12CD34", parsed.pairingCode)
    }

    @Test
    fun parseQrPairingPayload_invalidOrShortCode_returnsNull() {
        assertNull(GatewayProtocol.parseQrPairingPayload("not-json"))
        assertNull(GatewayProtocol.parseQrPairingPayload("""{"serverUrl":"https://x.com","pairingCode":"12"}"""))
    }

    @Test
    fun isValidRecipientPhone_enforcesE164() {
        assertTrue(GatewayProtocol.isValidRecipientPhone("+2348012345678"))
        assertTrue(GatewayProtocol.isValidRecipientPhone("+14155552671"))
        assertFalse(GatewayProtocol.isValidRecipientPhone("08012345678"))
        assertFalse(GatewayProtocol.isValidRecipientPhone("+012345"))
    }

    @Test
    fun aggregateSentParts_reportsSentOnlyWhenAllPartsSucceed() {
        val ok = -1 // android.app.Activity.RESULT_OK
        assertEquals("sent", GatewayProtocol.aggregateSentParts(listOf(ok, ok, ok), ok))
        assertEquals("failed", GatewayProtocol.aggregateSentParts(listOf(ok, 1, ok), ok))
        assertEquals("unknown", GatewayProtocol.aggregateSentParts(emptyList(), ok))
    }
}
