import voluptuous as vol

from homeassistant import config_entries
from homeassistant.core import callback

from .const import DOMAIN


LANGUAGES = {
    "auto": "Automatic (Home Assistant)",
    "en": "English",
    "pl": "Polski",
    "de": "Deutsch",
    "es": "Español",
}


class ShopMateConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle ShopMate configuration."""

    VERSION = 1

    async def async_step_user(self, user_input=None):
        """Handle the initial setup."""

        if self._async_current_entries():
            return self.async_abort(reason="already_configured")

        if user_input is not None:
            return self.async_create_entry(
                title="ShopMate",
                data={},
                options=user_input,
            )

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema({
                vol.Required(
                    "language",
                    default="auto"
                ): vol.In(LANGUAGES)
            })
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry):
        """Create the options flow."""
        return ShopMateOptionsFlow()


class ShopMateOptionsFlow(config_entries.OptionsFlow):
    """Handle ShopMate options."""

    async def async_step_init(self, user_input=None):
        """Configure ShopMate language."""

        if user_input is not None:
            return self.async_create_entry(
                title="",
                data=user_input
            )

        return self.async_show_form(
            step_id="init",
            data_schema=self.add_suggested_values_to_schema(
                vol.Schema({
                    vol.Required(
                        "language",
                        default="auto"
                    ): vol.In(LANGUAGES)
                }),
                self.config_entry.options,
            )
        )