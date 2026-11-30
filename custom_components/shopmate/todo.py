"""Shared to-do list for installations without the legacy Shopping List entity."""

from asyncio import Lock
from dataclasses import replace
from uuid import uuid4

from homeassistant.components.todo import TodoItem, TodoItemStatus, TodoListEntity, TodoListEntityFeature
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

from .const import DOMAIN


async def async_setup_entry(hass, entry, async_add_entities):
    if hass.data[DOMAIN].get("legacy_todo"):
        return
    storage = Store(hass, 1, "shopmate.shared_list", private=True)
    state = await storage.async_load()
    async_add_entities([ShopMateSharedList(storage, state)])


class ShopMateSharedList(TodoListEntity):
    _attr_name = "ShopMate Shared"
    _attr_unique_id = "shopmate_shared"
    _attr_should_poll = False
    _attr_extra_state_attributes = {"shopmate_shared": True}
    _attr_supported_features = (
        TodoListEntityFeature.CREATE_TODO_ITEM
        | TodoListEntityFeature.UPDATE_TODO_ITEM
        | TodoListEntityFeature.DELETE_TODO_ITEM
    )

    def __init__(self, storage, state):
        self._storage = storage
        self._lock = Lock()
        self._attr_todo_items = [
            TodoItem(uid=row["uid"], summary=row["summary"], status=TodoItemStatus(row["status"]))
            for row in (state or {}).get("items", [])
        ]

    async def async_added_to_hass(self):
        await super().async_added_to_hass()
        data = self.hass.data[DOMAIN]
        data["todo_entity_id"] = self.entity_id
        self.async_on_remove(data["track_todo"](self))

    async def _commit(self, items):
        await self._storage.async_save({"items": [
            {"uid": item.uid, "summary": item.summary, "status": item.status.value}
            for item in items
        ]})
        self._attr_todo_items = items
        self.async_write_ha_state()

    async def async_create_todo_item(self, item):
        async with self._lock:
            item = replace(item, uid=uuid4().hex, status=TodoItemStatus(item.status or TodoItemStatus.NEEDS_ACTION))
            await self._commit([*self.todo_items, item])

    async def async_update_todo_item(self, item):
        async with self._lock:
            stored = next((old for old in self.todo_items if old.uid == item.uid), None)
            if stored is None:
                raise HomeAssistantError("ShopMate list item not found")
            updated = replace(stored, summary=item.summary if item.summary is not None else stored.summary,
                              status=TodoItemStatus(item.status) if item.status is not None else stored.status)
            await self._commit([updated if old.uid == item.uid else old for old in self.todo_items])

    async def async_delete_todo_items(self, uids):
        async with self._lock:
            await self._commit([item for item in self.todo_items if item.uid not in uids])
