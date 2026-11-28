/**
 * Blood Component model - defines blood groups and component types
 * Uses PostgreSQL database for data operations (though data is primarily configuration)
 */

// Blood component definitions - configuration data, can be hardcoded or stored in DB
const bloodComponentDefinitions = [
  { group: 'A+', component_type: 'Whole Blood', description: 'A Positive Whole Blood' },
  { group: 'A-', component_type: 'Whole Blood', description: 'A Negative Whole Blood' },
  { group: 'B+', component_type: 'Whole Blood', description: 'B Positive Whole Blood' },
  { group: 'B-', component_type: 'Whole Blood', description: 'B Negative Whole Blood' },
  { group: 'AB+', component_type: 'Whole Blood', description: 'AB Positive Whole Blood' },
  { group: 'AB-', component_type: 'Whole Blood', description: 'AB Negative Whole Blood' },
  { group: 'O+', component_type: 'Whole Blood', description: 'O Positive Whole Blood' },
  { group: 'O-', component_type: 'Whole Blood', description: 'O Negative Whole Blood' },
  { group: 'A+', component_type: 'PRBC', description: 'A Positive Packed Red Blood Cells' },
  { group: 'O-', component_type: 'PRBC', description: 'O Negative Packed Red Blood Cells' },
  { group: 'A+', component_type: 'Platelets', description: 'A Positive Platelets' },
  { group: 'AB+', component_type: 'Platelets', description: 'AB Positive Platelets' },
  { group: 'A+', component_type: 'FFP', description: 'A Positive Fresh Frozen Plasma' },
  { group: 'AB', component_type: 'FFP', description: 'AB Fresh Frozen Plasma' }
];

/**
 * Get all blood component definitions
 * @returns {Array} List of component definitions
 */
async function getAll() {
  try {
    return bloodComponentDefinitions;
  } catch (err) {
    console.error('Error getting blood components:', err);
    throw err;
  }
}

/**
 * Get component by group
 * @param {string} group 
 * @returns {Object} Component definition or null
 */
async function getByGroup(group) {
  try {
    return bloodComponentDefinitions.find(c => c.group === group) || null;
  } catch (err) {
    console.error('Error getting component by group:', err);
    throw err;
  }
}

/**
 * Check if group is valid
 * @param {string} group 
 * @returns {boolean}
 */
async function isValidGroup(group) {
  try {
    return bloodComponentDefinitions.some(c => c.group === group);
  } catch (err) {
    console.error('Error checking valid group:', err);
    throw err;
  }
}

module.exports = {
  getAll,
  getByGroup,
  isValidGroup
};