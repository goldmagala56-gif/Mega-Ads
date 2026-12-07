const bcrypt = require('bcryptjs');
console.log(bcrypt.compareSync(process.argv[2], process.argv[3]));
