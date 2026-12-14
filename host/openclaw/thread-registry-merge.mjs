// Storage-neutral extraction of the existing host-current-v1 merge rules.
function registryComparableText(value) {
	if (typeof value !== "string") return "";
	return value.trim().toLocaleLowerCase("en-US").normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean).join(" ");
}
function registryEntryIdentity(entry) {
	const parentProjectID = registryComparableText(entry?.parentProjectID);
	const label = registryComparableText(entry?.label);
	return parentProjectID && label ? `${parentProjectID}\n${label}` : "";
}
function registryEntryKeys(entry) {
	const keys = new Set();
	const add = (value) => {
		if (typeof value === "string" && value.trim()) keys.add(value.trim());
	};
	add(entry?.threadID);
	add(entry?.currentBinding?.stableSessionKey);
	for (const binding of Array.isArray(entry?.bindings) ? entry.bindings : []) add(binding?.stableSessionKey);
	return keys;
}
function registryCurrentKeys(entry) {
	return registryEntryKeys({ threadID: entry?.threadID, currentBinding: entry?.currentBinding });
}
function registryKeysOverlap(left, right) {
	for (const key of left) if (right.has(key)) return true;
	return false;
}
// An exact thread or session key anywhere in the registry outranks a project
// and label match, so renaming onto a reused label updates the renamed entry
// instead of reviving an earlier removed entry that shares the new label.
// Several rows can hold one key, because a removed row keeps its history and a
// registry can be edited by hand. The row with the incoming thread ID comes
// first, then a row whose thread ID or current session is the incoming one,
// then a row that only lists the key in its history. Within each step an
// active row comes before a removed one, and registry order settles the rest.
// Keys compare exactly, as the session store reads them.
function registryFindThreadIndex(threads, incoming, mode) {
	const incomingID = typeof incoming?.threadID === "string" ? incoming.threadID.trim() : "";
	const incomingCurrent = registryCurrentKeys(incoming);
	const incomingKeys = registryEntryKeys(incoming);
	let keyed = -1;
	let keyedRank = Infinity;
	threads.forEach((candidate, index) => {
		const sameID = incomingID && typeof candidate?.threadID === "string" && candidate.threadID.trim() === incomingID;
		const step = sameID ? 0
			: registryKeysOverlap(incomingCurrent, registryCurrentKeys(candidate)) ? 1
			: registryKeysOverlap(incomingKeys, registryEntryKeys(candidate)) ? 2 : -1;
		if (step < 0) return;
		const rank = step * 2 + (candidate?.state === "removed" ? 1 : 0);
		if (rank < keyedRank) { keyed = index; keyedRank = rank; }
	});
	if (keyed >= 0) return keyed;
	const incomingIdentity = registryEntryIdentity(incoming);
	if (!incomingIdentity) return -1;
	return threads.findIndex((candidate) => registryEntryIdentity(candidate) === incomingIdentity
		&& (mode === "remove" || candidate?.state === "removed" || incoming?.explicitlyCreatedAtSeconds == null));
}
function registryNormalizedRevision(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 253402300800
		? value
		: null;
}
function registrySessionIDConflictKey(value) {
	return typeof value === "string" ? `0:${value}` : "1:";
}
function registryExistingBindingOwnsSessionID(existing, incoming) {
	const existingEpoch = registryNormalizedRevision(existing?.sessionStartedAtSeconds);
	const incomingEpoch = registryNormalizedRevision(incoming?.sessionStartedAtSeconds);
	if (existingEpoch !== null || incomingEpoch !== null) {
		if (existingEpoch === null) return false;
		if (incomingEpoch === null) return true;
		if (existingEpoch !== incomingEpoch) return existingEpoch > incomingEpoch;
		return registrySessionIDConflictKey(existing?.sessionID)
			>= registrySessionIDConflictKey(incoming?.sessionID);
	}
	const existingRevision = registryNormalizedRevision(existing?.sessionIDUpdatedAtSeconds);
	const incomingRevision = registryNormalizedRevision(incoming?.sessionIDUpdatedAtSeconds);
	if (existingRevision === null) return false;
	if (incomingRevision === null) return true;
	if (existingRevision !== incomingRevision) return existingRevision > incomingRevision;
	const existingTieBreaker = typeof existing?.sessionIDRevisionTieBreaker === "string"
		? existing.sessionIDRevisionTieBreaker
		: "";
	const incomingTieBreaker = typeof incoming?.sessionIDRevisionTieBreaker === "string"
		? incoming.sessionIDRevisionTieBreaker
		: "";
	if (existingTieBreaker !== incomingTieBreaker) return existingTieBreaker > incomingTieBreaker;
	return registrySessionIDConflictKey(existing?.sessionID)
		>= registrySessionIDConflictKey(incoming?.sessionID);
}
function registryMergeBinding(existing, incoming) {
	if (!existing) return incoming;
	if (!incoming) return existing;
	const merged = { ...existing, ...incoming };
	if (registryExistingBindingOwnsSessionID(existing, incoming)) {
		merged.sessionID = existing.sessionID;
		merged.sessionStartedAtSeconds = existing.sessionStartedAtSeconds;
		merged.sessionIDUpdatedAtSeconds = existing.sessionIDUpdatedAtSeconds;
		merged.sessionIDRevisionTieBreaker = existing.sessionIDRevisionTieBreaker;
	}
	return merged;
}
function registryMergeBindingLists(existing, incoming) {
	const merged = Array.isArray(incoming) ? incoming.map((binding) => ({ ...binding })) : [];
	for (const existingBinding of Array.isArray(existing) ? existing : []) {
		const key = typeof existingBinding?.stableSessionKey === "string"
			? existingBinding.stableSessionKey.trim().toLocaleLowerCase("en-US")
			: "";
		const index = merged.findIndex((binding) => (
			typeof binding?.stableSessionKey === "string"
				? binding.stableSessionKey.trim().toLocaleLowerCase("en-US")
				: ""
		) === key);
		if (index >= 0) merged[index] = registryMergeBinding(existingBinding, merged[index]);
		else merged.push(existingBinding);
	}
	return merged;
}
function registryMergeThread(existing, incoming, mode) {
	const merged = {
		...existing,
		...incoming,
		state: mode === "remove" ? "removed" : "active"
	};
	merged.currentBinding = registryMergeBinding(
		existing?.currentBinding,
		incoming?.currentBinding
	);
	merged.bindings = registryMergeBindingLists(existing?.bindings, incoming?.bindings);
	if (mode === "remove") {
		merged.explicitlyCreatedAtSeconds = incoming?.explicitlyCreatedAtSeconds ?? existing?.explicitlyCreatedAtSeconds;
	} else delete merged.removedAtSeconds;
	return merged;
}

export { registryFindThreadIndex, registryMergeThread, registryNormalizedRevision };
