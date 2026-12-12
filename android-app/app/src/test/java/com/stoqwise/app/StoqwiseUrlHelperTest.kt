package com.stoqwise.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StoqwiseUrlHelperTest {

    private val productionBaseUrl = "https://stoqwise.ai.studio/"

    @Test
    fun `extractHost parses production domain cleanly`() {
        assertEquals("stoqwise.ai.studio", StoqwiseUrlHelper.extractHost(productionBaseUrl))
        assertEquals("", StoqwiseUrlHelper.extractHost(null))
        assertEquals("", StoqwiseUrlHelper.extractHost("   "))
    }

    @Test
    fun `isInternalStoqwiseHost accepts production hosts and rejects stale preview or external hosts`() {
        assertTrue(StoqwiseUrlHelper.isInternalStoqwiseHost("stoqwise.ai.studio", productionBaseUrl))
        assertTrue(StoqwiseUrlHelper.isInternalStoqwiseHost("WWW.STOQWISE.AI.STUDIO", productionBaseUrl))
        assertFalse(
            StoqwiseUrlHelper.isInternalStoqwiseHost(
                "ais-pre-rpjpoig4u2vbsyvdgjkvlg-663253096971.europe-west2.run.app",
                productionBaseUrl
            )
        )
        assertFalse(StoqwiseUrlHelper.isInternalStoqwiseHost("example.com", productionBaseUrl))
        assertFalse(StoqwiseUrlHelper.isInternalStoqwiseHost(null, productionBaseUrl))
    }

    @Test
    fun `resolveLaunchUrl falls back to production url unless valid https stoqwise deep link`() {
        assertEquals(
            productionBaseUrl,
            StoqwiseUrlHelper.resolveLaunchUrl(null, null, null, productionBaseUrl)
        )
        assertEquals(
            productionBaseUrl,
            StoqwiseUrlHelper.resolveLaunchUrl(
                "http",
                "stoqwise.ai.studio",
                "http://stoqwise.ai.studio/portal",
                productionBaseUrl
            )
        )
        assertEquals(
            productionBaseUrl,
            StoqwiseUrlHelper.resolveLaunchUrl(
                "https",
                "ais-pre-rpjpoig4u2vbsyvdgjkvlg-663253096971.europe-west2.run.app",
                "https://ais-pre-rpjpoig4u2vbsyvdgjkvlg-663253096971.europe-west2.run.app/",
                productionBaseUrl
            )
        )
        assertEquals(
            "https://stoqwise.ai.studio/portal",
            StoqwiseUrlHelper.resolveLaunchUrl(
                "https",
                "stoqwise.ai.studio",
                "https://stoqwise.ai.studio/portal",
                productionBaseUrl
            )
        )
    }

    @Test
    fun `isMainFrameHttpFailure flags 404 and 5xx without blocking normal responses`() {
        assertTrue(StoqwiseUrlHelper.isMainFrameHttpFailure(404))
        assertTrue(StoqwiseUrlHelper.isMainFrameHttpFailure(500))
        assertTrue(StoqwiseUrlHelper.isMainFrameHttpFailure(502))
        assertTrue(StoqwiseUrlHelper.isMainFrameHttpFailure(503))

        assertFalse(StoqwiseUrlHelper.isMainFrameHttpFailure(200))
        assertFalse(StoqwiseUrlHelper.isMainFrameHttpFailure(302))
        assertFalse(StoqwiseUrlHelper.isMainFrameHttpFailure(401))
    }
}
