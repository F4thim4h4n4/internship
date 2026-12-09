'use strict';

module.exports = {
  ...require('./mobileValidator'),
  ...require('./emailValidator'),
  ...require('./coordinateValidator'),
  ...require('./municipalBoundaryValidator'),
  ...require('./textSanityValidator'),
};
