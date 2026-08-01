const userStates = {};

function getState(userId) {
    if (!userStates[userId]) userStates[userId] = { step: 'main', data: {} };
    return userStates[userId];
}
function setState(userId, step, data = {}) {
    userStates[userId] = { step, data };
}
function clearState(userId) {
    delete userStates[userId];
}

module.exports = { getState, setState, clearState };